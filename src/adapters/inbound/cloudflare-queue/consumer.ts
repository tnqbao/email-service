import type {
    Message,
    MessageBatch,
    QueueRetryOptions,
} from "@cloudflare/workers-types";

import { ERROR_CODES } from "@/application/errors/codes";
import type { ProcessingResult } from "@/application/processors/result";
import type { WorkerPool } from "@/shared/concurrency/pool";
import type { Logger } from "@/shared/logger/logger";
import type { MetricsRecorder } from "@/shared/metrics/metrics";

export interface QueueMessageProcessor {
    process(
        message: unknown,
        context?: { readonly attempt: number },
    ): Promise<ProcessingResult>;
}

export interface TerminalFailureRecord {
    readonly queueMessageId: string;
    readonly attempts: number;
    readonly code: string;
    readonly reason: string;
    readonly body: unknown;
}

export interface TerminalFailureHandler {
    handle(record: TerminalFailureRecord): Promise<void>;
}

export interface RetryDelayCalculator {
    shouldRetry?(attempt: number, retryable: boolean): boolean;
    calculateDelaySeconds(
        attempt: number,
        retryAfterMs?: number,
    ): number;
}

export interface CloudflareQueueConsumerOptions {
    readonly terminalFailureHandler?: TerminalFailureHandler;
    readonly retryDelayCalculator?: RetryDelayCalculator;
    readonly defaultRetryDelaySeconds?: number;
    readonly logger?: Logger;
    readonly metrics?: MetricsRecorder;
}

const DEFAULT_RETRY_DELAY_SECONDS = 30;
const MIN_CLOUDFLARE_RETRY_DELAY_SECONDS = 0;
const MAX_CLOUDFLARE_RETRY_DELAY_SECONDS = 43_200;

export class CloudflareQueueConsumer {
    private readonly defaultRetryDelaySeconds: number;

    constructor(
        private readonly processor: QueueMessageProcessor,
        private readonly workerPool: WorkerPool,
        private readonly options: CloudflareQueueConsumerOptions = {},
    ) {
        this.defaultRetryDelaySeconds =
            options.defaultRetryDelaySeconds ?? DEFAULT_RETRY_DELAY_SECONDS;
    }

    async consume(batch: MessageBatch<unknown>): Promise<void> {
        if (batch.messages.length === 0) {
            return;
        }

        this.options.metrics?.incrementReceived(batch.messages.length);

        await this.workerPool.execute(
            batch.messages,
            async (message: Message<unknown>): Promise<void> => {
                await this.handleMessage(message);
            },
        );
    }

    private async handleMessage(message: Message<unknown>): Promise<void> {
        const startedAt = Date.now();
        const result = await this.invokeProcessor(message, startedAt);

        if (result === null) {
            return;
        }

        const durationMs = Date.now() - startedAt;
        this.options.metrics?.recordProcessingLatency(durationMs);

        await this.dispatchResult(message, result, durationMs);
    }

    private async invokeProcessor(
        message: Message<unknown>,
        startedAt: number,
    ): Promise<ProcessingResult | null> {
        try {
            return await this.processor.process(message.body, {
                attempt: message.attempts,
            });
        } catch {
            const durationMs = Date.now() - startedAt;
            this.options.metrics?.incrementRetry();
            this.options.metrics?.recordProcessingLatency(durationMs);
            this.options.logger?.error("Unexpected queue adapter failure", {
                queueMessageId: message.id,
                attempt: message.attempts,
                status: "retry",
                errorCode: ERROR_CODES.ADAPTER_ERROR,
                durationMs,
            });
            this.retryMessage(message);
            return null;
        }
    }

    private async dispatchResult(
        message: Message<unknown>,
        result: ProcessingResult,
        durationMs: number,
    ): Promise<void> {
        switch (result.status) {
            case "success":
                this.acknowledgeSuccess(
                    message,
                    result.result.provider,
                    durationMs,
                );
                return;

            case "retry":
                await this.handleRetryResult(
                    message,
                    result.code,
                    result.reason,
                    durationMs,
                    result.retryAfterMs,
                );
                return;

            case "failed":
                await this.handleTerminalFailure(
                    message,
                    result.code,
                    result.reason,
                    durationMs,
                );
                return;
        }
    }

    private acknowledgeSuccess(
        message: Message<unknown>,
        provider: string,
        durationMs: number,
    ): void {
        this.options.metrics?.incrementSucceeded();
        this.options.logger?.info("Message processed successfully", {
            queueMessageId: message.id,
            attempt: message.attempts,
            provider,
            status: "success",
            durationMs,
        });
        message.ack();
    }

    private async handleRetryResult(
        message: Message<unknown>,
        code: string,
        reason: string,
        durationMs: number,
        retryAfterMs?: number,
    ): Promise<void> {
        if (!this.canRetryMessage(message.attempts)) {
            await this.handleTerminalFailure(message, code, reason, durationMs);
            return;
        }

        this.options.metrics?.incrementRetry();
        this.options.logger?.warn("Message scheduled for retry", {
            queueMessageId: message.id,
            attempt: message.attempts,
            status: "retry",
            errorCode: code,
            durationMs,
        });
        this.retryMessage(message, retryAfterMs);
    }

    private canRetryMessage(attempts: number): boolean {
        const shouldRetry = this.options.retryDelayCalculator?.shouldRetry;
        if (!shouldRetry) {
            return true;
        }

        return shouldRetry.call(
            this.options.retryDelayCalculator,
            attempts,
            true,
        );
    }

    private async handleTerminalFailure(
        message: Message<unknown>,
        code: string,
        reason: string,
        durationMs: number,
    ): Promise<void> {
        const recorded = await this.recordTerminalFailure(
            message,
            code,
            reason,
            durationMs,
        );
        if (!recorded) {
            return;
        }

        this.options.metrics?.incrementPermanentFailure();
        this.options.logger?.error("Message permanently failed", {
            queueMessageId: message.id,
            attempt: message.attempts,
            status: "failed",
            errorCode: code,
            durationMs,
        });
        message.ack();
    }

    private async recordTerminalFailure(
        message: Message<unknown>,
        code: string,
        reason: string,
        durationMs: number,
    ): Promise<boolean> {
        const handler = this.options.terminalFailureHandler;
        if (!handler) {
            return true;
        }

        try {
            await handler.handle({
                queueMessageId: message.id,
                attempts: message.attempts,
                code,
                reason,
                body: message.body,
            });
            this.options.metrics?.incrementDeadLetter();
            return true;
        } catch {
            this.options.metrics?.incrementRetry();
            this.options.logger?.error(
                "Failed to record terminal failure; retrying message",
                {
                    queueMessageId: message.id,
                    attempt: message.attempts,
                    status: "retry",
                    errorCode: ERROR_CODES.DLQ_ERROR,
                    durationMs,
                },
            );
            this.retryMessage(message);
            return false;
        }
    }

    private retryMessage(
        message: Message<unknown>,
        retryAfterMs?: number,
    ): void {
        const rawDelay = this.options.retryDelayCalculator
            ? this.options.retryDelayCalculator.calculateDelaySeconds(
                  message.attempts,
                  retryAfterMs,
              )
            : this.defaultRetryDelaySeconds;

        const delaySeconds = Math.min(
            Math.max(MIN_CLOUDFLARE_RETRY_DELAY_SECONDS, Math.floor(rawDelay)),
            MAX_CLOUDFLARE_RETRY_DELAY_SECONDS,
        );

        const retryOptions: QueueRetryOptions = { delaySeconds };
        message.retry(retryOptions);
    }
}
