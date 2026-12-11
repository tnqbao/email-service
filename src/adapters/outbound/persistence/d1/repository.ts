import type { D1Database } from "@cloudflare/workers-types";

import type {
    ClaimRequest,
    ClaimResult,
    EmailRepository,
    EmailRequestStatus,
    MarkFailedInput,
    MarkSentInput,
    TransitionResult,
} from "@/application/ports/repository";

interface ClaimRow {
    readonly attempt_count: number;
}

interface ExistingRow {
    readonly status: EmailRequestStatus;
    readonly payload_hash: string;
    readonly provider: string | null;
    readonly provider_message_id: string | null;
    readonly error_code: string | null;
    readonly error_reason: string | null;
    readonly lease_expires_at: number | null;
}

export class D1EmailRepository implements EmailRepository {
    constructor(private readonly db: D1Database) {}

    async claim(input: ClaimRequest): Promise<ClaimResult> {
        const leaseExpiresAt = input.nowMs + input.leaseDurationMs;

        const claimed = await this.db
            .prepare(
                `INSERT INTO email_requests (
                    request_source,
                    request_id,
                    payload_hash,
                    status,
                    lease_owner,
                    lease_expires_at,
                    attempt_count,
                    created_at,
                    updated_at
                ) VALUES (?, ?, ?, 'processing', ?, ?, 1, ?, ?)
                ON CONFLICT(request_source, request_id) DO UPDATE SET
                    status = 'processing',
                    lease_owner = excluded.lease_owner,
                    lease_expires_at = excluded.lease_expires_at,
                    attempt_count = email_requests.attempt_count + 1,
                    error_code = NULL,
                    error_reason = NULL,
                    updated_at = excluded.updated_at
                WHERE email_requests.payload_hash = excluded.payload_hash
                  AND (
                      email_requests.status = 'retryable_failed'
                      OR (
                          email_requests.status = 'processing'
                          AND email_requests.lease_expires_at <= excluded.updated_at
                      )
                  )
                RETURNING attempt_count`,
            )
            .bind(
                input.requestSource,
                input.requestId,
                input.payloadHash,
                input.ownerId,
                leaseExpiresAt,
                input.nowMs,
                input.nowMs,
            )
            .first<ClaimRow>();

        if (claimed !== null) {
            return {
                status: "claimed",
                ownerId: input.ownerId,
                attemptCount: claimed.attempt_count,
            };
        }

        const existing = await this.db
            .prepare(
                `SELECT
                    status,
                    payload_hash,
                    provider,
                    provider_message_id,
                    error_code,
                    error_reason,
                    lease_expires_at
                FROM email_requests
                WHERE request_source = ? AND request_id = ?`,
            )
            .bind(input.requestSource, input.requestId)
            .first<ExistingRow>();

        if (existing === null) {
            throw new Error(
                "Inconsistent repository state: claim rejected without existing record",
            );
        }

        if (existing.payload_hash !== input.payloadHash) {
            return { status: "payload_conflict" };
        }

        if (existing.status === "sent") {
            return {
                status: "already_sent",
                provider: existing.provider ?? "unknown",
                messageId: existing.provider_message_id ?? "",
            };
        }

        if (existing.status === "failed") {
            return {
                status: "already_failed",
                errorCode: existing.error_code ?? "FAILED",
                errorReason:
                    existing.error_reason ?? "Request previously failed",
            };
        }

        return {
            status: "in_progress",
            leaseExpiresAt: existing.lease_expires_at ?? input.nowMs,
        };
    }

    async markSent(input: MarkSentInput): Promise<TransitionResult> {
        const result = await this.db
            .prepare(
                `UPDATE email_requests
                SET status = 'sent',
                    provider = ?,
                    provider_message_id = ?,
                    lease_owner = NULL,
                    lease_expires_at = NULL,
                    error_code = NULL,
                    error_reason = NULL,
                    updated_at = ?
                WHERE request_source = ?
                  AND request_id = ?
                  AND status = 'processing'
                  AND lease_owner = ?`,
            )
            .bind(
                input.provider,
                input.messageId,
                input.nowMs,
                input.requestSource,
                input.requestId,
                input.ownerId,
            )
            .run();

        return result.meta.changes === 1 ? "updated" : "stale_owner";
    }

    async markRetryableFailed(
        input: MarkFailedInput,
    ): Promise<TransitionResult> {
        const result = await this.db
            .prepare(
                `UPDATE email_requests
                SET status = 'retryable_failed',
                    lease_owner = NULL,
                    lease_expires_at = NULL,
                    error_code = ?,
                    error_reason = ?,
                    updated_at = ?
                WHERE request_source = ?
                  AND request_id = ?
                  AND status = 'processing'
                  AND lease_owner = ?`,
            )
            .bind(
                input.errorCode,
                input.errorReason,
                input.nowMs,
                input.requestSource,
                input.requestId,
                input.ownerId,
            )
            .run();

        return result.meta.changes === 1 ? "updated" : "stale_owner";
    }

    async markFailed(input: MarkFailedInput): Promise<TransitionResult> {
        const result = await this.db
            .prepare(
                `UPDATE email_requests
                SET status = 'failed',
                    lease_owner = NULL,
                    lease_expires_at = NULL,
                    error_code = ?,
                    error_reason = ?,
                    updated_at = ?
                WHERE request_source = ?
                  AND request_id = ?
                  AND status = 'processing'
                  AND lease_owner = ?`,
            )
            .bind(
                input.errorCode,
                input.errorReason,
                input.nowMs,
                input.requestSource,
                input.requestId,
                input.ownerId,
            )
            .run();

        return result.meta.changes === 1 ? "updated" : "stale_owner";
    }
}
