import type {
    Message,
    MessageBatch,
    QueueRetryOptions,
} from "@cloudflare/workers-types";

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

const MAX_CLOUDFLARE_RETRY_DELAY_SECONDS = 43_200;

export class CloudflareQueueConsumer {
    private readonly defaultRetryDelaySeconds: number;

    constructor(
        private readonly processor: QueueMessageProcessor,
        private readonly workerPool: WorkerPool,
        private readonly options: CloudflareQueueConsumerOptions = {},
    ) {
        this.defaultRetryDelaySeconds =
            options.defaultRetryDelaySeconds ?? 30;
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

    private async handleMessage(
        message: Message<unknown>,
    ): Promise<void> {
        const startedAt = Date.now();
        let result: ProcessingResult;

        try {
            result = await this.processor.process(message.body, {
                attempt: message.attempts,
            });
        } catch {
            this.options.metrics?.incrementRetry();
            this.options.metrics?.recordProcessingLatency(
                Date.now() - startedAt,
            );
            this.options.logger?.error("Unexpected queue adapter failure", {
                queueMessageId: message.id,
                attempt: message.attempts,
                status: "retry",
                errorCode: "ADAPTER_ERROR",
                durationMs: Date.now() - startedAt,
            });
            this.retryMessage(message);
            return;
        }

        const durationMs = Date.now() - startedAt;
        this.options.metrics?.recordProcessingLatency(durationMs);

        switch (result.status) {
            case "success": {
                this.options.metrics?.incrementSucceeded();
                this.options.logger?.info("Message processed successfully", {
                    queueMessageId: message.id,
                    attempt: message.attempts,
                    provider: result.result.provider,
                    status: "success",
                    durationMs,
                });
                message.ack();
                return;
            }

            case "retry": {
                const canRetry =
                    this.options.retryDelayCalculator?.shouldRetry
                        ? this.options.retryDelayCalculator.shouldRetry(
                              message.attempts,
                              true,
                          )
                        : true;

                if (!canRetry) {
                    await this.handleTerminalFailure(
                        message,
                        result.code,
                        result.reason,
                        durationMs,
                    );
                    return;
                }

                this.options.metrics?.incrementRetry();
                this.options.logger?.warn("Message scheduled for retry", {
                    queueMessageId: message.id,
                    attempt: message.attempts,
                    status: "retry",
                    errorCode: result.code,
                    durationMs,
                });
                this.retryMessage(message, result.retryAfterMs);
                return;
            }

            case "failed": {
                await this.handleTerminalFailure(
                    message,
                    result.code,
                    result.reason,
                    durationMs,
                );
                return;
            }
        }
    }

    private async handleTerminalFailure(
        message: Message<unknown>,
        code: string,
        reason: string,
        durationMs: number,
    ): Promise<void> {
        if (this.options.terminalFailureHandler) {
            try {
                await this.options.terminalFailureHandler.handle({
                    queueMessageId: message.id,
                    attempts: message.attempts,
                    code,
                    reason,
                    body: message.body,
                });
                this.options.metrics?.incrementDeadLetter();
            } catch {
                this.options.metrics?.incrementRetry();
                this.options.logger?.error(
                    "Failed to record terminal failure; retrying message",
                    {
                        queueMessageId: message.id,
                        attempt: message.attempts,
                        status: "retry",
                        errorCode: "DLQ_ERROR",
                        durationMs,
                    },
                );
                this.retryMessage(message);
                return;
            }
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
            Math.max(0, Math.floor(rawDelay)),
            MAX_CLOUDFLARE_RETRY_DELAY_SECONDS,
        );

        const retryOptions: QueueRetryOptions = { delaySeconds };
        message.retry(retryOptions);
    }
}
