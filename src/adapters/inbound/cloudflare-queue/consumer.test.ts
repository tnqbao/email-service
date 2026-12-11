import type {
    Message,
    MessageBatch,
} from "@cloudflare/workers-types";
import { describe, expect, it, vi } from "vitest";

import {
    CloudflareQueueConsumer,
    type QueueMessageProcessor,
    type TerminalFailureHandler,
} from "@/adapters/inbound/cloudflare-queue/consumer";
import type { ProcessingResult } from "@/application/processors/result";
import { WorkerPool } from "@/shared/concurrency/pool";

function createMockMessage(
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

    const message: Message<unknown> = {
        id,
        timestamp: new Date("2026-12-11T07:00:00Z"),
        body,
        attempts,
        ack,
        retry,
    };

    return { message, ack, retry };
}

function createMockBatch(
    messages: readonly Message<unknown>[],
): MessageBatch<unknown> {
    return {
        queue: "email-requests",
        messages,
        metadata: {
            metrics: {
                backlogCount: messages.length,
                backlogBytes: 0,
                oldestMessageTimestamp: new Date("2026-12-11T07:00:00Z"),
            },
        },
        ackAll: vi.fn(),
        retryAll: vi.fn(),
    };
}

describe("CloudflareQueueConsumer", () => {
    it("should acknowledge messages processed successfully", async () => {
        const processor: QueueMessageProcessor = {
            process: vi.fn().mockResolvedValue({
                status: "success",
                result: { messageId: "msg-1", provider: "resend" },
            } satisfies ProcessingResult),
        };

        const consumer = new CloudflareQueueConsumer(
            processor,
            new WorkerPool(2),
        );

        const m1 = createMockMessage("q-1", { id: "1" });
        const batch = createMockBatch([m1.message]);

        await consumer.consume(batch);

        expect(m1.ack).toHaveBeenCalledTimes(1);
        expect(m1.retry).not.toHaveBeenCalled();
        expect(batch.ackAll).not.toHaveBeenCalled();
        expect(batch.retryAll).not.toHaveBeenCalled();
    });

    it("should retry messages with temporary failure using configured delay", async () => {
        const processor: QueueMessageProcessor = {
            process: vi.fn().mockResolvedValue({
                status: "retry",
                code: "PROVIDER_ERROR",
                reason: "Email provider request failed",
            } satisfies ProcessingResult),
        };

        const consumer = new CloudflareQueueConsumer(
            processor,
            new WorkerPool(2),
            {
                retryDelayCalculator: {
                    calculateDelaySeconds: attempt => attempt * 15,
                },
            },
        );

        const m1 = createMockMessage("q-1", { id: "1" }, 2);
        await consumer.consume(createMockBatch([m1.message]));

        expect(m1.retry).toHaveBeenCalledTimes(1);
        expect(m1.retry).toHaveBeenCalledWith({ delaySeconds: 30 });
        expect(m1.ack).not.toHaveBeenCalled();
    });

    it("should record permanent failure before acknowledging message", async () => {
        const callOrder: string[] = [];
        const processor: QueueMessageProcessor = {
            process: vi.fn().mockResolvedValue({
                status: "failed",
                code: "INVALID_EVENT",
                reason: "Invalid email request event",
            } satisfies ProcessingResult),
        };

        const terminalFailureHandler: TerminalFailureHandler = {
            handle: vi.fn().mockImplementation(async () => {
                callOrder.push("record");
            }),
        };

        const consumer = new CloudflareQueueConsumer(
            processor,
            new WorkerPool(2),
            { terminalFailureHandler },
        );

        const m1 = createMockMessage("q-1", { bad: true });
        m1.ack.mockImplementation(() => {
            callOrder.push("ack");
        });

        await consumer.consume(createMockBatch([m1.message]));

        expect(terminalFailureHandler.handle).toHaveBeenCalledTimes(1);
        expect(callOrder).toEqual(["record", "ack"]);
        expect(m1.retry).not.toHaveBeenCalled();
    });

    it("should retry instead of ack when recording terminal failure throws", async () => {
        const processor: QueueMessageProcessor = {
            process: vi.fn().mockResolvedValue({
                status: "failed",
                code: "DOMAIN_ERROR",
                reason: "Invalid email message",
            } satisfies ProcessingResult),
        };

        const terminalFailureHandler: TerminalFailureHandler = {
            handle: vi.fn().mockRejectedValue(new Error("DLQ write failed")),
        };

        const consumer = new CloudflareQueueConsumer(
            processor,
            new WorkerPool(2),
            { terminalFailureHandler, defaultRetryDelaySeconds: 20 },
        );

        const m1 = createMockMessage("q-1", { id: "1" });
        await consumer.consume(createMockBatch([m1.message]));

        expect(m1.ack).not.toHaveBeenCalled();
        expect(m1.retry).toHaveBeenCalledTimes(1);
        expect(m1.retry).toHaveBeenCalledWith({ delaySeconds: 20 });
    });

    it("should handle mixed-result batches independently", async () => {
        const processor: QueueMessageProcessor = {
            process: vi.fn().mockImplementation(async (body: unknown) => {
                const id = (body as { id: string }).id;
                if (id === "ok") {
                    return {
                        status: "success",
                        result: { messageId: "m-ok", provider: "resend" },
                    } satisfies ProcessingResult;
                }
                if (id === "temp") {
                    return {
                        status: "retry",
                        code: "PROVIDER_ERROR",
                        reason: "Temporary",
                    } satisfies ProcessingResult;
                }
                if (id === "bad") {
                    return {
                        status: "failed",
                        code: "INVALID_EVENT",
                        reason: "Malformed",
                    } satisfies ProcessingResult;
                }
                throw new Error("Unexpected crash");
            }),
        };

        const terminalFailureHandler: TerminalFailureHandler = {
            handle: vi.fn().mockResolvedValue(undefined),
        };

        const consumer = new CloudflareQueueConsumer(
            processor,
            new WorkerPool(2),
            { terminalFailureHandler, defaultRetryDelaySeconds: 10 },
        );

        const mOk = createMockMessage("q-ok", { id: "ok" });
        const mTemp = createMockMessage("q-temp", { id: "temp" });
        const mBad = createMockMessage("q-bad", { id: "bad" });
        const mCrash = createMockMessage("q-crash", { id: "crash" });

        const batch = createMockBatch([
            mOk.message,
            mTemp.message,
            mBad.message,
            mCrash.message,
        ]);

        await consumer.consume(batch);

        expect(mOk.ack).toHaveBeenCalledTimes(1);
        expect(mOk.retry).not.toHaveBeenCalled();

        expect(mTemp.retry).toHaveBeenCalledWith({ delaySeconds: 10 });
        expect(mTemp.ack).not.toHaveBeenCalled();

        expect(terminalFailureHandler.handle).toHaveBeenCalledTimes(1);
        expect(mBad.ack).toHaveBeenCalledTimes(1);
        expect(mBad.retry).not.toHaveBeenCalled();

        expect(mCrash.retry).toHaveBeenCalledWith({ delaySeconds: 10 });
        expect(mCrash.ack).not.toHaveBeenCalled();

        expect(batch.retryAll).not.toHaveBeenCalled();
    });

    it("should enforce bounded concurrency via WorkerPool", async () => {
        let active = 0;
        let peak = 0;

        const processor: QueueMessageProcessor = {
            process: vi.fn().mockImplementation(async () => {
                active++;
                peak = Math.max(peak, active);
                try {
                    await new Promise<void>(resolve => setTimeout(resolve, 10));
                    return {
                        status: "success",
                        result: { messageId: "m", provider: "resend" },
                    } satisfies ProcessingResult;
                } finally {
                    active--;
                }
            }),
        };

        const consumer = new CloudflareQueueConsumer(
            processor,
            new WorkerPool(2),
        );

        const messages = Array.from({ length: 6 }, (_, i) =>
            createMockMessage(`q-${i}`, { i }),
        );

        await consumer.consume(createMockBatch(messages.map(m => m.message)));

        expect(peak).toBe(2);
        for (const m of messages) {
            expect(m.ack).toHaveBeenCalledTimes(1);
        }
    });

    it("should handle invalid payloads safely without crashing batch", async () => {
        const processor: QueueMessageProcessor = {
            process: vi.fn().mockResolvedValue({
                status: "failed",
                code: "INVALID_EVENT",
                reason: "Invalid email request event",
            } satisfies ProcessingResult),
        };

        const consumer = new CloudflareQueueConsumer(
            processor,
            new WorkerPool(2),
        );

        const m1 = createMockMessage("q-null", null);
        const m2 = createMockMessage("q-str", "not-an-object");

        await consumer.consume(createMockBatch([m1.message, m2.message]));

        expect(m1.ack).toHaveBeenCalledTimes(1);
        expect(m2.ack).toHaveBeenCalledTimes(1);
    });
});
