import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type {
    Message,
    MessageBatch,
    Queue,
} from "@cloudflare/workers-types";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DeadLetterMessage } from "@/adapters/inbound/cloudflare-queue/dlq";
import type { OutboundEvent } from "@/application/ports/event-publisher";
import {
    createCloudflareRuntime,
    type CloudflareEnv,
} from "@/bootstrap/cloudflare";
import { createSqliteD1Adapter } from "../helpers/sqlite-d1";

const migration0001 = readFileSync(
    fileURLToPath(
        new URL(
            "../../src/adapters/outbound/persistence/d1/migrations/0001_init.sql",
            import.meta.url,
        ),
    ),
    "utf8",
);

const migration0002 = readFileSync(
    fileURLToPath(
        new URL(
            "../../src/adapters/outbound/persistence/d1/migrations/0002_event_outbox.sql",
            import.meta.url,
        ),
    ),
    "utf8",
);

function createQueueMessage(
    id: string,
    body: unknown,
    attempts = 1,
): {
    message: Message<unknown>;
    ack: ReturnType<typeof vi.fn>;
    retry: ReturnType<typeof vi.fn>;
} {
    const ack = vi.fn();
    const retry = vi.fn();

    return {
        message: {
            id,
            timestamp: new Date("2026-12-11T09:00:00Z"),
            body,
            attempts,
            ack,
            retry,
        },
        ack,
        retry,
    };
}

function createBatch(messages: readonly Message<unknown>[]): MessageBatch<unknown> {
    return {
        queue: "email-requests",
        messages,
        metadata: {
            metrics: {
                backlogCount: messages.length,
                backlogBytes: 0,
                oldestMessageTimestamp: new Date("2026-12-11T09:00:00Z"),
            },
        },
        ackAll: vi.fn(),
        retryAll: vi.fn(),
    };
}

function validEvent(id: string, to = "user@example.com") {
    return {
        specversion: "1.0",
        id,
        source: "auth-service",
        type: "email.send.requested",
        time: "2026-12-11T09:00:00Z",
        datacontenttype: "application/json",
        data: {
            to,
            template: "verify-email",
            variables: { name: "Alice", otp: "123456" },
        },
    };
}

describe("Cloudflare Queue + D1 Integration Workflow", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("should process valid events, deduplicate repeats, publish outbound events, and route invalid events to DLQ", async () => {
        const db = createSqliteD1Adapter([migration0001, migration0002]);
        const publishedEvents: OutboundEvent[] = [];
        const dlqMessages: DeadLetterMessage[] = [];

        const fetchMock = vi.fn().mockImplementation(async () =>
            new Response(JSON.stringify({ id: "re_ok_1" }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            }),
        );
        vi.stubGlobal("fetch", fetchMock);

        const env: CloudflareEnv = {
            EMAIL_PROVIDER: "resend",
            EMAIL_FROM: "noreply@example.com",
            RESEND_API_KEY: "re_test_key",
            WORKER_CONCURRENCY: "2",
            RETRY_MAX_ATTEMPTS: "3",
            RETRY_BASE_DELAY_MS: "2000",
            RETRY_MAX_DELAY_MS: "30000",
            RETRY_JITTER: "false",
            LOG_ENABLED: "false",
            EMAIL_DB: db,
            EMAIL_EVENTS_QUEUE: {
                send: vi.fn().mockImplementation(async (evt: OutboundEvent) => {
                    publishedEvents.push(evt);
                }),
            } as unknown as Queue<OutboundEvent>,
            EMAIL_DLQ: {
                send: vi
                    .fn()
                    .mockImplementation(async (msg: DeadLetterMessage) => {
                        dlqMessages.push(msg);
                    }),
            } as unknown as Queue<DeadLetterMessage>,
        };

        const runtime = createCloudflareRuntime(env);

        const mValid = createQueueMessage("q-1", validEvent("req-1"));
        const mInvalid = createQueueMessage("q-2", { broken: true });

        await runtime.consumer.consume(
            createBatch([mValid.message, mInvalid.message]),
        );

        expect(mValid.ack).toHaveBeenCalledTimes(1);
        expect(mInvalid.ack).toHaveBeenCalledTimes(1);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(publishedEvents).toHaveLength(1);
        expect(publishedEvents[0]?.type).toBe("email.sent");
        expect(dlqMessages).toHaveLength(1);
        expect(dlqMessages[0]?.code).toBe("INVALID_EVENT");

        // Duplicate delivery of req-1 must NOT call Resend again
        const mDuplicate = createQueueMessage("q-3", validEvent("req-1"));
        await runtime.consumer.consume(createBatch([mDuplicate.message]));

        expect(mDuplicate.ack).toHaveBeenCalledTimes(1);
        expect(fetchMock).toHaveBeenCalledTimes(1);

        const snapshot = runtime.metrics.snapshot();
        expect(snapshot.messagesReceived).toBe(3);
        expect(snapshot.processingSucceeded).toBe(2);
        expect(snapshot.duplicateRequests).toBe(1);
        expect(snapshot.deadLetterMessages).toBe(1);
        expect(snapshot.activeClaims).toBe(0);
    });

    it("should recover unpublished outbound events via outbox flush without resending email", async () => {
        const db = createSqliteD1Adapter([migration0001, migration0002]);
        const publishedEvents: OutboundEvent[] = [];

        const fetchMock = vi.fn().mockResolvedValue(
            new Response(JSON.stringify({ id: "re_ok_outbox" }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            }),
        );
        vi.stubGlobal("fetch", fetchMock);

        const eventQueueSend = vi
            .fn()
            .mockRejectedValueOnce(new Error("Queue temporarily down"))
            .mockImplementationOnce(async (evt: OutboundEvent) => {
                publishedEvents.push(evt);
            });

        const runtime = createCloudflareRuntime({
            EMAIL_PROVIDER: "resend",
            EMAIL_FROM: "noreply@example.com",
            RESEND_API_KEY: "re_test_key",
            LOG_ENABLED: "false",
            EMAIL_DB: db,
            EMAIL_EVENTS_QUEUE: {
                send: eventQueueSend,
            } as unknown as Queue<OutboundEvent>,
        });

        const m1 = createQueueMessage("q-outbox", validEvent("req-outbox"));
        await runtime.consumer.consume(createBatch([m1.message]));

        // Email sent and ACKed even though outbound queue failed
        expect(m1.ack).toHaveBeenCalledTimes(1);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(publishedEvents).toHaveLength(0);

        // Scheduled outbox flush recovers the unpublished event without resending email
        const flushResult = await runtime.outboxDispatcher?.flush();
        expect(flushResult).toEqual({ fetched: 1, published: 1, failed: 0 });
        expect(publishedEvents).toHaveLength(1);
        expect(publishedEvents[0]?.type).toBe("email.sent");
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("should retry temporary provider failures and route to DLQ when attempts are exhausted", async () => {
        const db = createSqliteD1Adapter([migration0001, migration0002]);
        const dlqMessages: DeadLetterMessage[] = [];

        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue(
                new Response("Service Unavailable", { status: 503 }),
            ),
        );

        const runtime = createCloudflareRuntime({
            EMAIL_PROVIDER: "resend",
            EMAIL_FROM: "noreply@example.com",
            RESEND_API_KEY: "re_test_key",
            RETRY_MAX_ATTEMPTS: "3",
            RETRY_BASE_DELAY_MS: "5000",
            RETRY_MAX_DELAY_MS: "60000",
            RETRY_JITTER: "false",
            LOG_ENABLED: "false",
            EMAIL_DB: db,
            EMAIL_DLQ: {
                send: vi
                    .fn()
                    .mockImplementation(async (msg: DeadLetterMessage) => {
                        dlqMessages.push(msg);
                    }),
            } as unknown as Queue<DeadLetterMessage>,
        });

        // Attempt 1 -> retry with 5s delay
        const attempt1 = createQueueMessage("q-r1", validEvent("req-retry"), 1);
        await runtime.consumer.consume(createBatch([attempt1.message]));
        expect(attempt1.retry).toHaveBeenCalledWith({ delaySeconds: 5 });
        expect(attempt1.ack).not.toHaveBeenCalled();

        // Attempt 3 (maxAttempts reached) -> route to DLQ then ack
        const attempt3 = createQueueMessage("q-r3", validEvent("req-retry"), 3);
        await runtime.consumer.consume(createBatch([attempt3.message]));
        expect(attempt3.ack).toHaveBeenCalledTimes(1);
        expect(attempt3.retry).not.toHaveBeenCalled();
        expect(dlqMessages).toHaveLength(1);
        expect(dlqMessages[0]?.requestId).toBe("req-retry");
        expect(dlqMessages[0]?.code).toBe("PROVIDER_ERROR");
    });
});
