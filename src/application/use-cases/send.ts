import type { SendCommand } from "../commands/send";
import {
    ClaimInProgressError,
    IdempotencyConflictError,
    StaleClaimError,
} from "../errors/idempotency";
import { ProviderError } from "../errors/provider";
import { RendererError } from "../errors/renderer";
import type { EmailProvider, SendResult } from "../ports/provider";
import type { TemplateRenderer } from "../ports/renderer";
import type { EmailRepository } from "../ports/repository";
import type { EmailMessage } from "../../domain/entities/message";
import { DomainError } from "../../domain/errors/domain";
import { EmailAddress } from "../../domain/value-objects/address";
import { hashPayload } from "../../shared/hash/payload";
import type { MetricsRecorder } from "../../shared/metrics/metrics";

export interface SendUseCaseOptions {
    readonly leaseDurationMs?: number;
    readonly now?: () => number;
    readonly generateOwnerId?: () => string;
    readonly metrics?: MetricsRecorder;
}

const DEFAULT_LEASE_DURATION_MS = 60_000;

export class SendUseCase {
    private readonly leaseDurationMs: number;
    private readonly now: () => number;
    private readonly generateOwnerId: () => string;
    private readonly metrics?: MetricsRecorder;

    constructor(
        private readonly provider: EmailProvider,
        private readonly renderer: TemplateRenderer,
        private readonly repository?: EmailRepository,
        options: SendUseCaseOptions = {},
    ) {
        this.leaseDurationMs =
            options.leaseDurationMs ?? DEFAULT_LEASE_DURATION_MS;
        this.now = options.now ?? (() => Date.now());
        this.generateOwnerId =
            options.generateOwnerId ?? (() => crypto.randomUUID());
        if (options.metrics) {
            this.metrics = options.metrics;
        }
    }

    async execute(command: SendCommand): Promise<SendResult> {
        if (!this.repository) {
            return this.renderAndSend(command);
        }

        const payloadHash = await hashPayload({
            to: command.to,
            template: command.template,
            variables: command.variables,
        });

        const ownerId = this.generateOwnerId();
        const claim = await this.repository.claim({
            requestSource: command.requestSource,
            requestId: command.requestId,
            payloadHash,
            ownerId,
            nowMs: this.now(),
            leaseDurationMs: this.leaseDurationMs,
        });

        switch (claim.status) {
            case "already_sent":
                this.metrics?.incrementDuplicate();
                return {
                    provider: claim.provider,
                    messageId: claim.messageId,
                };

            case "already_failed":
                this.metrics?.incrementDuplicate();
                throw new DomainError(claim.errorReason);

            case "payload_conflict":
                throw new IdempotencyConflictError(
                    "Conflicting payload for existing request identity",
                );

            case "in_progress":
                throw new ClaimInProgressError(
                    "Request is already being processed",
                    claim.leaseExpiresAt,
                );

            case "claimed":
                break;
        }

        this.metrics?.incrementActiveClaims();
        let result: SendResult;

        try {
            try {
                result = await this.renderAndSend(command);
            } catch (error: unknown) {
                await this.recordFailure(command, ownerId, error);
                throw error;
            }

            const transition = await this.repository.markSent({
                requestSource: command.requestSource,
                requestId: command.requestId,
                ownerId,
                provider: result.provider,
                messageId: result.messageId,
                nowMs: this.now(),
            });

            if (transition === "stale_owner") {
                throw new StaleClaimError(
                    "Processing lease was lost before completion",
                );
            }

            return result;
        } finally {
            this.metrics?.decrementActiveClaims();
        }
    }

    private async renderAndSend(command: SendCommand): Promise<SendResult> {
        const to = EmailAddress.create(command.to);

        const rendered = await this.renderer.render(
            command.template,
            command.variables,
        );

        const message: EmailMessage = {
            id: JSON.stringify([
                command.requestSource,
                command.requestId,
            ]),
            to,
            subject: rendered.subject,
            html: rendered.html,
            ...(rendered.text !== undefined
                ? { text: rendered.text }
                : {}),
        };

        const providerStart = this.now();
        try {
            return await this.provider.send(message);
        } finally {
            this.metrics?.recordProviderLatency(this.now() - providerStart);
        }
    }

    private async recordFailure(
        command: SendCommand,
        ownerId: string,
        error: unknown,
    ): Promise<void> {
        if (!this.repository) {
            return;
        }

        const isPermanent =
            error instanceof DomainError ||
            error instanceof RendererError ||
            (error instanceof ProviderError && !error.retryable);

        const errorCode =
            error instanceof DomainError
                ? "DOMAIN_ERROR"
                : error instanceof RendererError
                  ? "RENDERER_ERROR"
                  : error instanceof ProviderError
                    ? "PROVIDER_ERROR"
                    : "INTERNAL_ERROR";

        const errorReason =
            error instanceof DomainError
                ? "Invalid email message"
                : error instanceof RendererError
                  ? "Failed to render email template"
                  : error instanceof ProviderError
                    ? "Email provider request failed"
                    : "Unexpected processing error";

        const payload = {
            requestSource: command.requestSource,
            requestId: command.requestId,
            ownerId,
            errorCode,
            errorReason,
            nowMs: this.now(),
        };

        try {
            if (isPermanent) {
                await this.repository.markFailed(payload);
            } else {
                await this.repository.markRetryableFailed(payload);
            }
        } catch {
            // Preserve original failure; lease expiration guarantees recovery
        }
    }
}
