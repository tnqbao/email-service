# RULE_MUST_FOLLOW.md

Architectural and engineering rules for `email-service` (Hexagonal Architecture / Ports & Adapters).

## 1. Dependency Direction
- `src/domain/`: Pure domain models, value objects, and domain errors. **Zero** dependencies on frameworks, SDKs, `adapters/`, `application/`, or `bootstrap/`.
- `src/ports/`: Inbound and outbound port interfaces. May reference `domain/` and `contracts/` only.
- `src/contracts/`: Shared DTOs, schemas, and message contracts between boundaries.
- `src/templates/`: Email template definitions and rendering logic. Must not depend on `adapters/` or `bootstrap/`.
- `src/application/`: Use-cases and orchestration. Depends only on `domain/`, `ports/`, `contracts/`, and `templates/`. Never import concrete `adapters/`.
- `src/adapters/`:
  - `inbound/` (`cloudflare-queue`, `aws-sqs`, `rabbitmq`): Translates transport events into application calls via inbound ports.
  - `outbound/` (`email/resend`, `email/ses`, `email/smtp`, `persistence/d1`, `persistence/postgres`): Implements outbound ports.
  - Adapters must **not** import other adapters.
- `src/bootstrap/` (`cloudflare.ts`, `lambda.ts`, `standalone.ts`): Composition root only. Wires concrete adapters to application use-cases per target runtime.

## 2. Runtime Portability
- Keep `domain/`, `application/`, `ports/`, `contracts/`, and `templates/` runtime-agnostic (compatible with Cloudflare Workers, AWS Lambda, and Node.js).
- Avoid Node-only built-ins (`fs`, `net`, `process`) outside `bootstrap/standalone.ts` and Node-specific adapters (`rabbitmq`, `smtp`, `postgres`).

## 3. Testing & Deployments
- All unit and integration tests belong under `tests/`.
- Infrastructure and deployment manifests belong under `deployments/{cloudflare,aws,helm}/`.
