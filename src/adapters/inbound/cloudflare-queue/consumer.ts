import type {
    Message,
    MessageBatch,
    QueueRetryOptions,
} from "@cloudflare/workers-types";

import type { ProcessingResult } from "@/application/processors/result";
import type { WorkerPool } from "@/shared/concurrency/pool";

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
        let result: ProcessingResult;

        try {
            result = await this.processor.process(message.body, {
                attempt: message.attempts,
            });
        } catch {
            this.retryMessage(message);
            return;
        }

        switch (result.status) {
            case "success": {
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
                    );
                    return;
                }

                this.retryMessage(message, result.retryAfterMs);
                return;
            }

            case "failed": {
                await this.handleTerminalFailure(
                    message,
                    result.code,
                    result.reason,
                );
                return;
            }
        }
    }

    private async handleTerminalFailure(
        message: Message<unknown>,
        code: string,
        reason: string,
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
            } catch {
                this.retryMessage(message);
                return;
            }
        }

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
