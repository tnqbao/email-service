-- Migration 0001: Email request idempotency and processing state machine
CREATE TABLE IF NOT EXISTS email_requests (
    request_source TEXT NOT NULL,
    request_id TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    status TEXT NOT NULL CHECK (
        status IN ('processing', 'sent', 'retryable_failed', 'failed')
    ),
    lease_owner TEXT,
    lease_expires_at INTEGER,
    attempt_count INTEGER NOT NULL DEFAULT 1,
    provider TEXT,
    provider_message_id TEXT,
    error_code TEXT,
    error_reason TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (request_source, request_id)
);

CREATE INDEX IF NOT EXISTS idx_email_requests_status_lease
    ON email_requests (status, lease_expires_at);
