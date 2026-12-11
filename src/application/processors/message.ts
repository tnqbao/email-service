import {
    sendRequestedSchema,
    type SendRequestedEvent,
} from "../../contracts/events/send-requested";

import { DomainError } from "../../domain/errors/domain";

import { ERROR_CODES, ERROR_REASONS } from "../errors/codes";

import {
    ClaimInProgressError,
    IdempotencyConflictError,
    StaleClaimError,
} from "../errors/idempotency";

import { ProviderError } from "../errors/provider";

import { RendererError } from "../errors/renderer";

import { createFailedEvent, createSentEvent } from "../events/factory";

import type { SendResult } from "../ports/provider";

import type { OutboxDispatcher } from "../services/outbox-dispatcher";

import type { SendUseCase } from "../use-cases/send";

import type { ProcessingResult } from "./result";

export interface MessageProcessorOptions {
    readonly outboxDispatcher?: OutboxDispatcher;
    readonly serviceSource?: string;
}

const DEFAULT_SERVICE_SOURCE = "email-service";

function classifyProviderError(error: ProviderError): ProcessingResult {
    if (!error.retryable) {
        return {
            status: "failed",
            code: ERROR_CODES.PROVIDER_ERROR,
            reason: ERROR_REASONS[ERROR_CODES.PROVIDER_ERROR],
        };
    }

    return {
        status: "retry",
        code: ERROR_CODES.PROVIDER_ERROR,
        reason: ERROR_REASONS[ERROR_CODES.PROVIDER_ERROR],
        ...(error.retryAfterMs !== undefined
            ? { retryAfterMs: error.retryAfterMs }
            : {}),
    };
}

export class MessageProcessor {
    private readonly serviceSource: string;

    constructor(
        private readonly sendUseCase: SendUseCase,
        private readonly options: MessageProcessorOptions = {},
    ) {
        this.serviceSource =
            options.serviceSource ?? DEFAULT_SERVICE_SOURCE;
    }

    async process(message: unknown): Promise<ProcessingResult> {
        const parsed = sendRequestedSchema.safeParse(message);

        if (!parsed.success) {
            return {
                status: "failed",
                code: ERROR_CODES.INVALID_EVENT,
                reason: ERROR_REASONS[ERROR_CODES.INVALID_EVENT],
            };
        }

        return this.processValidatedEvent(parsed.data);
    }

    private async processValidatedEvent(
        event: SendRequestedEvent,
    ): Promise<ProcessingResult> {
        try {
            const result = await this.sendUseCase.execute({
                requestId: event.id,
                requestSource: event.source,
                to: event.data.to,
                template: event.data.template,
                variables: event.data.variables,
            });

            await this.publishSentEvent(event, result);

            return {
                status: "success",
                result,
            };
        } catch (error: unknown) {
            const classified = this.handleError(error);
            await this.publishFailedEvent(event, classified);
            return classified;
        }
    }

    private async publishSentEvent(
        event: SendRequestedEvent,
        result: SendResult,
    ): Promise<void> {
        const dispatcher = this.options.outboxDispatcher;
        if (!dispatcher) {
            return;
        }

        try {
            const sentEvent = await createSentEvent({
                serviceSource: this.serviceSource,
                requestId: event.id,
                requestSource: event.source,
                to: event.data.to,
                provider: result.provider,
                messageId: result.messageId,
            });
            await dispatcher.enqueueAndPublish(sentEvent);
        } catch {
            // Do not resend email solely because result-event publication failed
        }
    }

    private async publishFailedEvent(
        event: SendRequestedEvent,
        classified: ProcessingResult,
    ): Promise<void> {
        const dispatcher = this.options.outboxDispatcher;
        if (!dispatcher || classified.status !== "failed") {
            return;
        }

        try {
            const failedEvent = await createFailedEvent({
                serviceSource: this.serviceSource,
                requestId: event.id,
                requestSource: event.source,
                to: event.data.to,
                code: classified.code,
                reason: classified.reason,
            });
            await dispatcher.enqueueAndPublish(failedEvent);
        } catch {
            // Best-effort failure event enqueue
        }
    }

    private handleError(error: unknown): ProcessingResult {
        if (error instanceof ProviderError) {
            return classifyProviderError(error);
        }

        if (error instanceof RendererError) {
            return {
                status: "failed",
                code: ERROR_CODES.RENDERER_ERROR,
                reason: ERROR_REASONS[ERROR_CODES.RENDERER_ERROR],
            };
        }

        if (error instanceof DomainError) {
            return {
                status: "failed",
                code: ERROR_CODES.DOMAIN_ERROR,
                reason: ERROR_REASONS[ERROR_CODES.DOMAIN_ERROR],
            };
        }

        if (error instanceof IdempotencyConflictError) {
            return {
                status: "failed",
                code: ERROR_CODES.PAYLOAD_CONFLICT,
                reason: ERROR_REASONS[ERROR_CODES.PAYLOAD_CONFLICT],
            };
        }

        if (error instanceof ClaimInProgressError) {
            return {
                status: "retry",
                code: ERROR_CODES.CLAIM_IN_PROGRESS,
                reason: ERROR_REASONS[ERROR_CODES.CLAIM_IN_PROGRESS],
            };
        }

        if (error instanceof StaleClaimError) {
            return {
                status: "retry",
                code: ERROR_CODES.STALE_CLAIM,
                reason: ERROR_REASONS[ERROR_CODES.STALE_CLAIM],
            };
        }

        return {
            status: "retry",
            code: ERROR_CODES.INTERNAL_ERROR,
            reason: ERROR_REASONS[ERROR_CODES.INTERNAL_ERROR],
        };
    }
}
