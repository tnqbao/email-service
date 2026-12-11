# Cloudflare Workers Deployment Guide

This guide covers deploying and operating `email-service` on Cloudflare Workers, Cloudflare Queues, and Cloudflare D1.

## 1. Configuration Reference

### Public Environment Variables (`[vars]` in `wrangler.toml`)

| Variable | Default | Description |
|---|---|---|
| `EMAIL_PROVIDER` | `resend` | Active email provider (`resend` supported on Cloudflare) |
| `EMAIL_FROM` | *(required)* | Verified sender email address |
| `REQUEST_TIMEOUT_MS` | `10000` | Provider HTTP timeout in milliseconds (`100`–`120000`) |
| `WORKER_CONCURRENCY` | `5` | Maximum concurrent messages per batch (`1`–`100`) |
| `RETRY_MAX_ATTEMPTS` | `5` | Maximum delivery attempts before routing to DLQ (`1`–`20`) |
| `RETRY_BASE_DELAY_MS` | `5000` | Initial exponential backoff delay in ms |
| `RETRY_MAX_DELAY_MS` | `300000` | Maximum retry backoff delay in ms |
| `RETRY_JITTER` | `true` | Enable equal jitter to avoid retry storms (`true`/`false`) |
| `LOG_LEVEL` | `info` | Structured log level (`debug`, `info`, `warn`, `error`) |
| `LOG_ENABLED` | `true` | Enable/disable structured JSON logging |
| `LEASE_DURATION_MS` | `60000` | Atomic processing lease duration in ms |
| `SERVICE_SOURCE` | `email-service` | CloudEvents `source` for outbound events |

### Secrets (Never commit to Git)

- `RESEND_API_KEY`: Resend API key, configured via `wrangler secret put`.

## 2. Resource Creation

```bash
# Create D1 database and update database_id in wrangler.toml
npx wrangler d1 create email-service-db

# Create queues
npx wrangler queues create email-requests
npx wrangler queues create email-requests-dlq
npx wrangler queues create email-events
```

## 3. Database Migrations

```bash
# Local development
npx wrangler d1 migrations apply email-service-db --local --config deployments/cloudflare/wrangler.toml

# Remote / production
npx wrangler d1 migrations apply email-service-db --remote --config deployments/cloudflare/wrangler.toml
```

## 4. Secrets Configuration

```bash
npx wrangler secret put RESEND_API_KEY --config deployments/cloudflare/wrangler.toml
```

## 5. Local Development & Dry-Run Build

```bash
npm run build:cloudflare
npx wrangler dev --config deployments/cloudflare/wrangler.toml
```

## 6. Deployment & Rollback

```bash
# Deploy (requires explicit authorization and valid Cloudflare credentials)
npx wrangler deploy --config deployments/cloudflare/wrangler.toml

# Rollback to previous version
npx wrangler rollback --config deployments/cloudflare/wrangler.toml
```

## 7. Dead Letter Queue (DLQ) Inspection & Replay

1. Inspect dead-lettered messages in `email-requests-dlq`. Each record contains sanitized metadata (`queueMessageId`, `requestSource`, `requestId`, `eventType`, `attempts`, `code`, `reason`, `failedAt`) without OTPs or credentials.
2. Check the request state in D1 before replaying:
   ```sql
   SELECT request_source, request_id, status, attempt_count, error_code, updated_at
   FROM email_requests
   WHERE request_source = ? AND request_id = ?;
   ```
3. **Never replay** requests whose status is `sent` (D1 will also deduplicate them automatically).
4. For eligible requests (`retryable_failed` or resolved `failed` after fixing root cause), republish the original CloudEvent preserving the exact original `source` and `id` so idempotency identity is maintained.

## 8. Delivery Semantics & Residual Risks

- The service provides **at-least-once** message processing with **D1 atomic deduplication** and **Resend `Idempotency-Key`** (SHA-256 of `[requestSource, requestId]`).
- **Residual duplicate-send risk:** If Resend accepts an email and the worker fails before D1 `markSent` commits, a subsequent retry reuses the same `Idempotency-Key`. Resend caches idempotent responses for 24 hours; if a retry occurs after Resend's retention window expires (or with a future provider lacking idempotency support), a duplicate email could be sent.
- Outbound `email.sent` indicates **provider acceptance**, not confirmed recipient inbox delivery.

## 9. Operational Troubleshooting

- **Stuck `processing` rows:** Leases expire automatically after `LEASE_DURATION_MS` and are atomically recovered on the next delivery attempt.
- **Unpublished outbound events:** The `*/5 * * * *` cron trigger invokes `OutboxDispatcher.flush()` to recover pending rows in `event_outbox` without resending emails.
