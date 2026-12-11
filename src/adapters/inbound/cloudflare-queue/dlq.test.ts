import type { Queue } from "@cloudflare/workers-types";
import { describe, expect, it, vi } from "vitest";

import {
    CloudflareDlqHandler,
    type DeadLetterMessage,
} from "@/adapters/inbound/cloudflare-queue/dlq";

describe("CloudflareDlqHandler", () => {
    it("should send sanitized failure metadata without sensitive payload fields", async () => {
        const send = vi.fn().mockResolvedValue(undefined);
        const dlq = { send } as unknown as Queue<DeadLetterMessage>;

        const handler = new CloudflareDlqHandler(
            dlq,
            () => new Date("2026-12-11T07:30:00.000Z"),
        );

        await handler.handle({
            queueMessageId: "q-99",
            attempts: 5,
            code: "PROVIDER_ERROR",
            reason: "Email provider request failed",
            body: {
                id: "req-42",
                source: "auth-service",
                type: "email.send.requested",
                data: {
                    to: "secret@example.com",
                    template: "verify-email",
                    variables: { otp: "999999", token: "secret-token" },
                },
            },
        });

        expect(send).toHaveBeenCalledTimes(1);
        const payload = send.mock.calls[0]?.[0] as DeadLetterMessage;
        expect(payload).toEqual({
            queueMessageId: "q-99",
            requestSource: "auth-service",
            requestId: "req-42",
            eventType: "email.send.requested",
            attempts: 5,
            code: "PROVIDER_ERROR",
            reason: "Email provider request failed",
            failedAt: "2026-12-11T07:30:00.000Z",
        });

        const serialized = JSON.stringify(payload);
        expect(serialized).not.toContain("999999");
        expect(serialized).not.toContain("secret-token");
        expect(serialized).not.toContain("secret@example.com");
    });

    it("should handle non-object bodies safely", async () => {
        const send = vi.fn().mockResolvedValue(undefined);
        const dlq = { send } as unknown as Queue<DeadLetterMessage>;

        const handler = new CloudflareDlqHandler(
            dlq,
            () => new Date("2026-12-11T07:30:00.000Z"),
        );

        await handler.handle({
            queueMessageId: "q-100",
            attempts: 1,
            code: "INVALID_EVENT",
            reason: "Invalid email request event",
            body: "corrupted-payload",
        });

        expect(send).toHaveBeenCalledWith({
            queueMessageId: "q-100",
            attempts: 1,
            code: "INVALID_EVENT",
            reason: "Invalid email request event",
            failedAt: "2026-12-11T07:30:00.000Z",
        });
    });
});
