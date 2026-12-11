export const ERROR_CODES = {
    INVALID_EVENT: "INVALID_EVENT",
    PROVIDER_ERROR: "PROVIDER_ERROR",
    RENDERER_ERROR: "RENDERER_ERROR",
    DOMAIN_ERROR: "DOMAIN_ERROR",
    PAYLOAD_CONFLICT: "PAYLOAD_CONFLICT",
    CLAIM_IN_PROGRESS: "CLAIM_IN_PROGRESS",
    STALE_CLAIM: "STALE_CLAIM",
    INTERNAL_ERROR: "INTERNAL_ERROR",
    ADAPTER_ERROR: "ADAPTER_ERROR",
    DLQ_ERROR: "DLQ_ERROR",
    FAILED: "FAILED",
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export const ERROR_REASONS: Readonly<Record<ErrorCode, string>> = {
    [ERROR_CODES.INVALID_EVENT]: "Invalid email request event",
    [ERROR_CODES.PROVIDER_ERROR]: "Email provider request failed",
    [ERROR_CODES.RENDERER_ERROR]: "Failed to render email template",
    [ERROR_CODES.DOMAIN_ERROR]: "Invalid email message",
    [ERROR_CODES.PAYLOAD_CONFLICT]: "Conflicting payload for request identity",
    [ERROR_CODES.CLAIM_IN_PROGRESS]: "Request is already being processed",
    [ERROR_CODES.STALE_CLAIM]: "Processing lease was lost",
    [ERROR_CODES.INTERNAL_ERROR]: "Unexpected processing error",
    [ERROR_CODES.ADAPTER_ERROR]: "Unexpected queue adapter failure",
    [ERROR_CODES.DLQ_ERROR]: "Failed to record terminal failure",
    [ERROR_CODES.FAILED]: "Request previously failed",
};
