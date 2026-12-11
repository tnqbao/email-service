import { describe, expect, it } from "vitest";

import {
    createFailedEvent,
    createSentEvent,
} from "@/application/events/factory";

describe("Outbound event factory", () => {
    it("should create a valid email.sent event with deterministic id", async () => {
        const now = new Date("2026-12-11T08:00:00.000Z");

        const first = await createSentEvent({
            serviceSource: "email-service",
            requestId: "req-1",
            requestSource: "auth-service",
            to: "user@example.com",
            provider: "resend",
            messageId: "msg-123",
            now,
        });

        const second = await createSentEvent({
            serviceSource: "email-service",
            requestId: "req-1",
            requestSource: "auth-service",
            to: "user@example.com",
            provider: "resend",
            messageId: "msg-123",
            now,
        });

        expect(first.id).toBe(second.id);
        expect(first.type).toBe("email.sent");
        expect(first.data).toEqual({
            requestId: "req-1",
            requestSource: "auth-service",
            to: "user@example.com",
            provider: "resend",
            messageId: "msg-123",
            sentAt: "2026-12-11T08:00:00.000Z",
        });
    });

    it("should create a valid email.failed event with deterministic id", async () => {
        const now = new Date("2026-12-11T08:00:00.000Z");

        const event = await createFailedEvent({
            serviceSource: "email-service",
            requestId: "req-2",
            requestSource: "auth-service",
            to: "user@example.com",
            code: "RENDERER_ERROR",
            reason: "Failed to render email template",
            now,
        });

        expect(event.type).toBe("email.failed");
        expect(event.id.startsWith("email.failed:")).toBe(true);
        expect(event.data.requestId).toBe("req-2");
        expect(event.data.code).toBe("RENDERER_ERROR");
    });

    it("should reject invalid outbound event data", async () => {
        await expect(
            createSentEvent({
                serviceSource: "email-service",
                requestId: "req-3",
                requestSource: "auth-service",
                to: "not-an-email",
                provider: "resend",
                messageId: "msg-1",
            }),
        ).rejects.toThrow();
    });
});
