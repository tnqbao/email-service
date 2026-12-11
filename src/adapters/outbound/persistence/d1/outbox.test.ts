import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it, vi } from "vitest";

import { D1EventOutbox } from "@/adapters/outbound/persistence/d1/outbox";
import { createSentEvent } from "@/application/events/factory";
import type { EventPublisher } from "@/application/ports/event-publisher";
import { OutboxDispatcher } from "@/application/services/outbox-dispatcher";
import { createSqliteD1Adapter } from "../../../../../tests/helpers/sqlite-d1";

const migration0002 = readFileSync(
    fileURLToPath(
        new URL("./migrations/0002_event_outbox.sql", import.meta.url),
    ),
    "utf8",
);

describe("D1EventOutbox & OutboxDispatcher", () => {
    it("should enqueue, recover failed publication, and mark published on retry", async () => {
        const outbox = new D1EventOutbox(
            createSqliteD1Adapter([migration0002]),
        );

        const publish = vi
            .fn()
            .mockRejectedValueOnce(new Error("Queue temporarily unavailable"))
            .mockResolvedValueOnce(undefined);

        const publisher: EventPublisher = { publish };
        const dispatcher = new OutboxDispatcher(outbox, publisher);

        const event = await createSentEvent({
            serviceSource: "email-service",
            requestId: "req-outbox-1",
            requestSource: "auth-service",
            to: "user@example.com",
            provider: "resend",
            messageId: "msg-1",
        });

        // Initial publish fails -> durably persisted in outbox, does not throw
        const firstAttempt = await dispatcher.enqueueAndPublish(event);
        expect(firstAttempt).toBe(false);

        const pendingBeforeFlush = await outbox.fetchPending(10);
        expect(pendingBeforeFlush).toHaveLength(1);
        expect(pendingBeforeFlush[0]?.attempts).toBe(1);

        // Recovery flush succeeds
        const summary = await dispatcher.flush(10);
        expect(summary).toEqual({ fetched: 1, published: 1, failed: 0 });

        const pendingAfterFlush = await outbox.fetchPending(10);
        expect(pendingAfterFlush).toHaveLength(0);
    });

    it("should deduplicate repeated enqueue calls with the same event id", async () => {
        const outbox = new D1EventOutbox(
            createSqliteD1Adapter([migration0002]),
        );

        const event = await createSentEvent({
            serviceSource: "email-service",
            requestId: "req-dup",
            requestSource: "auth-service",
            to: "user@example.com",
            provider: "resend",
            messageId: "msg-dup",
        });

        await outbox.enqueue(event, 1_000);
        await outbox.enqueue(event, 2_000);

        const pending = await outbox.fetchPending(10);
        expect(pending).toHaveLength(1);
    });
});
