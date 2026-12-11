export type EmailRequestStatus =
    | "processing"
    | "sent"
    | "retryable_failed"
    | "failed";

export interface RequestIdentity {
    readonly requestSource: string;
    readonly requestId: string;
}

export interface ClaimRequest extends RequestIdentity {
    readonly payloadHash: string;
    readonly ownerId: string;
    readonly nowMs: number;
    readonly leaseDurationMs: number;
}

export type ClaimResult =
    | {
          readonly status: "claimed";
          readonly ownerId: string;
          readonly attemptCount: number;
      }
    | {
          readonly status: "already_sent";
          readonly provider: string;
          readonly messageId: string;
      }
    | {
          readonly status: "already_failed";
          readonly errorCode: string;
          readonly errorReason: string;
      }
    | {
          readonly status: "in_progress";
          readonly leaseExpiresAt: number;
      }
    | {
          readonly status: "payload_conflict";
      };

export interface MarkSentInput extends RequestIdentity {
    readonly ownerId: string;
    readonly provider: string;
    readonly messageId: string;
    readonly nowMs: number;
}

export interface MarkFailedInput extends RequestIdentity {
    readonly ownerId: string;
    readonly errorCode: string;
    readonly errorReason: string;
    readonly nowMs: number;
}

export type TransitionResult = "updated" | "stale_owner";

export interface EmailRepository {
    claim(input: ClaimRequest): Promise<ClaimResult>;
    markSent(input: MarkSentInput): Promise<TransitionResult>;
    markRetryableFailed(input: MarkFailedInput): Promise<TransitionResult>;
    markFailed(input: MarkFailedInput): Promise<TransitionResult>;
}
