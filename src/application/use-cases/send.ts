import type { SendCommand } from "../commands/send";
import { ERROR_CODES, ERROR_REASONS, type ErrorCode } from "../errors/codes";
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

interface FailureClassification {
    readonly isPermanent: boolean;
    readonly errorCode: ErrorCode;
    readonly errorReason: string;
}

const DEFAULT_LEASE_DURATION_MS = 60_000;

function classifySendFailure(error: unknown): FailureClassification {
    if (error instanceof DomainError) {
        return {
            isPermanent: true,
            errorCode: ERROR_CODES.DOMAIN_ERROR,
            errorReason: ERROR_REASONS[ERROR_CODES.DOMAIN_ERROR],
        };
    }

    if (error instanceof RendererError) {
        return {
            isPermanent: true,
            errorCode: ERROR_CODES.RENDERER_ERROR,
            errorReason: ERROR_REASONS[ERROR_CODES.RENDERER_ERROR],
        };
    }

    if (error instanceof ProviderError) {
        return {
            isPermanent: !error.retryable,
            errorCode: ERROR_CODES.PROVIDER_ERROR,
            errorReason: ERROR_REASONS[ERROR_CODES.PROVIDER_ERROR],
        };
    }

    return {
        isPermanent: false,
        errorCode: ERROR_CODES.INTERNAL_ERROR,
        errorReason: ERROR_REASONS[ERROR_CODES.INTERNAL_ERROR],
    };
}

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

        return this.executeWithIdempotency(command, this.repository);
    }

    private async executeWithIdempotency(
        command: SendCommand,
        repository: EmailRepository,
    ): Promise<SendResult> {
        const payloadHash = await hashPayload({
            to: command.to,
            template: command.template,
            variables: command.variables,
        });

        const ownerId = this.generateOwnerId();
        const claim = await repository.claim({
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
                    ERROR_REASONS[ERROR_CODES.PAYLOAD_CONFLICT],
                );

            case "in_progress":
                throw new ClaimInProgressError(
                    ERROR_REASONS[ERROR_CODES.CLAIM_IN_PROGRESS],
                    claim.leaseExpiresAt,
                );

            case "claimed":
                return this.processClaimedRequest(command, repository, ownerId);
        }
    }

    private async processClaimedRequest(
        command: SendCommand,
        repository: EmailRepository,
        ownerId: string,
    ): Promise<SendResult> {
        this.metrics?.incrementActiveClaims();

        try {
            const result = await this.sendOrRecordFailure(
                command,
                repository,
                ownerId,
            );
            await this.commitSentState(command, repository, ownerId, result);
            return result;
        } finally {
            this.metrics?.decrementActiveClaims();
        }
    }

    private async sendOrRecordFailure(
        command: SendCommand,
        repository: EmailRepository,
        ownerId: string,
    ): Promise<SendResult> {
        try {
            return await this.renderAndSend(command);
        } catch (error: unknown) {
            await this.recordFailure(command, repository, ownerId, error);
            throw error;
        }
    }

    private async commitSentState(
        command: SendCommand,
        repository: EmailRepository,
        ownerId: string,
        result: SendResult,
    ): Promise<void> {
        const transition = await repository.markSent({
            requestSource: command.requestSource,
            requestId: command.requestId,
            ownerId,
            provider: result.provider,
            messageId: result.messageId,
            nowMs: this.now(),
        });

        if (transition === "stale_owner") {
            throw new StaleClaimError(ERROR_REASONS[ERROR_CODES.STALE_CLAIM]);
        }
    }

    private async renderAndSend(command: SendCommand): Promise<SendResult> {
        const to = EmailAddress.create(command.to);

        const rendered = await this.renderer.render(
            command.template,
            command.variables,
        );

        const message: EmailMessage = {
            id: JSON.stringify([command.requestSource, command.requestId]),
            to,
            subject: rendered.subject,
            html: rendered.html,
            ...(rendered.text !== undefined ? { text: rendered.text } : {}),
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
        repository: EmailRepository,
        ownerId: string,
        error: unknown,
    ): Promise<void> {
        const classification = classifySendFailure(error);
        const payload = {
            requestSource: command.requestSource,
            requestId: command.requestId,
            ownerId,
            errorCode: classification.errorCode,
            errorReason: classification.errorReason,
            nowMs: this.now(),
        };

        try {
            const transition = classification.isPermanent
                ? repository.markFailed(payload)
                : repository.markRetryableFailed(payload);
            await transition;
        } catch {
            // Preserve original failure; lease expiration guarantees recovery
        }
    }
}
