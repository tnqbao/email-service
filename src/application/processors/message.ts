import {
    sendRequestedSchema,
} from "../../contracts/events/send-requested";

import {
    DomainError,
} from "../../domain/errors/domain";

import {
    ClaimInProgressError,
    IdempotencyConflictError,
    StaleClaimError,
} from "../errors/idempotency";

import {
    ProviderError,
} from "../errors/provider";

import {
    RendererError,
} from "../errors/renderer";

import type {
    SendUseCase,
} from "../use-cases/send";

import type {
    ProcessingResult,
} from "./result";

export class MessageProcessor {
    constructor(
        private readonly sendUseCase: SendUseCase,
    ) {}

    async process(
        message: unknown,
    ): Promise<ProcessingResult> {
        const parsed = sendRequestedSchema.safeParse(message);

        if (!parsed.success) {
            return {
                status: "failed",
                code: "INVALID_EVENT",
                reason: "Invalid email request event",
            };
        }

        const event = parsed.data;

        try {
            const result = await this.sendUseCase.execute({
                requestId: event.id,
                requestSource: event.source,
                to: event.data.to,
                template: event.data.template,
                variables: event.data.variables,
            });

            return {
                status: "success",
                result,
            };
        } catch (error: unknown) {
            return this.handleError(error);
        }
    }

    private handleError(
        error: unknown,
    ): ProcessingResult {
        if (error instanceof ProviderError) {
            if (error.retryable) {
                return {
                    status: "retry",
                    code: "PROVIDER_ERROR",
                    reason: "Email provider request failed",
                    ...(error.retryAfterMs !== undefined
                        ? { retryAfterMs: error.retryAfterMs }
                        : {}),
                };
            }

            return {
                status: "failed",
                code: "PROVIDER_ERROR",
                reason: "Email provider request failed",
            };
        }

        if (error instanceof RendererError) {
            return {
                status: "failed",
                code: "RENDERER_ERROR",
                reason: "Failed to render email template",
            };
        }

        if (error instanceof DomainError) {
            return {
                status: "failed",
                code: "DOMAIN_ERROR",
                reason: "Invalid email message",
            };
        }

        if (error instanceof IdempotencyConflictError) {
            return {
                status: "failed",
                code: "PAYLOAD_CONFLICT",
                reason: "Conflicting payload for request identity",
            };
        }

        if (error instanceof ClaimInProgressError) {
            return {
                status: "retry",
                code: "CLAIM_IN_PROGRESS",
                reason: "Request is already being processed",
            };
        }

        if (error instanceof StaleClaimError) {
            return {
                status: "retry",
                code: "STALE_CLAIM",
                reason: "Processing lease was lost",
            };
        }

        return {
            status: "retry",
            code: "INTERNAL_ERROR",
            reason: "Unexpected processing error",
        };
    }
}
