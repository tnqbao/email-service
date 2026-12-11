# Email Service Architecture & Multi-Runtime Portability

`email-service` follows **Hexagonal Architecture (Ports & Adapters)** so that all domain rules, use-cases, templates, idempotency orchestration, retry policies, and event contracts remain completely independent of cloud providers and runtimes.

## 1. Architectural Boundaries

- **`src/domain/`**: Pure domain entities (`EmailMessage`), value objects (`EmailAddress`), and domain errors (`DomainError`). Zero external SDK, framework, or runtime imports.
- **`src/contracts/`**: CloudEvents 1.0 schemas (`email.send.requested`, `email.sent`, `email.failed`) validated with Zod.
- **`src/application/`**:
  - `ports/`: Runtime-agnostic interfaces (`EmailProvider`, `TemplateRenderer`, `EmailRepository`, `EventPublisher`, `EventOutbox`).
  - `commands/` & `use-cases/`: `SendCommand`, `SendUseCase` with atomic idempotency lease management.
  - `processors/`: `MessageProcessor` & `ProcessingResult` error classification without broker-specific ACK/NACK logic.
  - `events/` & `services/`: Deterministic CloudEvents factory and `OutboxDispatcher` for recoverable event publication.
- **`src/templates/`**: Portable Mustache templates with strict Zod variable schemas.
- **`src/shared/`**: Reusable runtime-agnostic primitives (`WorkerPool`, `RetryPolicy`, `StructuredLogger`, `MetricsRecorder`, `hashPayload`).
- **`src/adapters/`**: Infrastructure-specific inbound and outbound adapters (`cloudflare-queue`, `email/resend`, `events/cloudflare-queue`, `persistence/d1`, `renderers/mustache`).
- **`src/bootstrap/`**: Composition roots (`cloudflare.ts`, plus placeholders `lambda.ts` and `standalone.ts`).

## 2. Multi-Runtime Migration Strategy

The Cloudflare Workers + Queues + D1 + Resend deployment is the primary verified milestone. Migrating to AWS or Kubernetes requires **zero changes** to `src/domain/`, `src/application/`, `src/contracts/`, `src/templates/`, or `src/shared/` — only implementing the target adapters and composition root:

| Component | Cloudflare (Implemented) | AWS (Migration Path) | Kubernetes (Migration Path) |
|---|---|---|---|
| Compute | Cloudflare Workers (`src/bootstrap/cloudflare.ts`) | AWS Lambda (`src/bootstrap/lambda.ts`) | Deployment (`src/bootstrap/standalone.ts`) |
| Queue | Cloudflare Queues (`adapters/inbound/cloudflare-queue`) | Amazon SQS (`adapters/inbound/aws-sqs`) | RabbitMQ (`adapters/inbound/rabbitmq`) |
| Database | Cloudflare D1 (`adapters/outbound/persistence/d1`) | PostgreSQL / DynamoDB adapter | PostgreSQL (`adapters/outbound/persistence/postgres`) |
| Email | Resend (`adapters/outbound/email/resend`) | Amazon SES (`adapters/outbound/email/ses`) | SMTP or Resend (`adapters/outbound/email/smtp`) |
| Configuration | Worker bindings + secrets (`parseConfig(env)`) | Lambda environment + Secrets Manager | ConfigMap + Kubernetes Secrets |
| Logging | Workers Logs (`StructuredLogger` JSON stdout) | CloudWatch Logs (`StructuredLogger` JSON stdout) | Structured stdout (`StructuredLogger`) |

## 3. Delivery Guarantees & Residual Risks

- **Processing guarantee:** At-least-once message delivery with atomic persistent deduplication (keyed by CloudEvents `source + id`) and deterministic provider-level `Idempotency-Key` (SHA-256 of `[requestSource, requestId]`).
- **Residual duplicate-send risk:** The system does **not** claim exactly-once email delivery. If an email provider accepts a request and persistence (`markSent`) fails before completion, subsequent retries reuse the same `Idempotency-Key`. Duplicate sends remain possible if a retry occurs after the provider's idempotency retention window expires (e.g., 24 hours on Resend) or if a future provider does not support idempotency keys.
- **Event publication guarantee:** Outbound `email.sent` and `email.failed` events are persisted to `event_outbox` before publication and recovered via `OutboxDispatcher.flush()`. An email is never resent solely because outbound event publication failed.
