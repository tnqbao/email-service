import { describe, expect, it } from "vitest";

import { failedSchema } from "@/contracts/events/failed";
import { sendRequestedSchema } from "@/contracts/events/send-requested";
import { sentSchema } from "@/contracts/events/sent";

describe("Event contracts", () => {
    it("should validate email.send.requested CloudEvent", () => {
        const result = sendRequestedSchema.safeParse({
            specversion: "1.0",
            id: "req-1",
            source: "auth-service",
            type: "email.send.requested",
            time: "2026-12-11T07:00:00Z",
            datacontenttype: "application/json",
            data: {
                to: "user@example.com",
                template: "verify-email",
                variables: { name: "Alice", otp: "123456" },
            },
        });
        expect(result.success).toBe(true);
    });

    it("should reject invalid email.send.requested events", () => {
        expect(
            sendRequestedSchema.safeParse({
                specversion: "2.0",
                id: "req-1",
                source: "auth-service",
                type: "email.send.requested",
                time: "2026-12-11T07:00:00Z",
                datacontenttype: "application/json",
                data: { to: "user@example.com", template: "v", variables: {} },
            }).success,
        ).toBe(false);

        expect(
            sendRequestedSchema.safeParse({
                specversion: "1.0",
                id: "req-1",
                source: "auth-service",
                type: "email.send.requested",
                time: "not-a-timestamp",
                datacontenttype: "application/json",
                data: { to: "bad-email", template: "v", variables: {} },
            }).success,
        ).toBe(false);
    });

    it("should validate email.sent and email.failed schemas", () => {
        expect(
            sentSchema.safeParse({
                specversion: "1.0",
                id: "evt-1",
                source: "email-service",
                type: "email.sent",
                time: "2026-12-11T07:00:00Z",
                datacontenttype: "application/json",
                data: {
                    requestId: "req-1",
                    requestSource: "auth-service",
                    to: "user@example.com",
                    provider: "resend",
                    messageId: "msg-1",
                    sentAt: "2026-12-11T07:00:00Z",
                },
            }).success,
        ).toBe(true);

        expect(
            failedSchema.safeParse({
                specversion: "1.0",
                id: "evt-2",
                source: "email-service",
                type: "email.failed",
                time: "2026-12-11T07:00:00Z",
                datacontenttype: "application/json",
                data: {
                    requestId: "req-1",
                    requestSource: "auth-service",
                    to: "user@example.com",
                    code: "DOMAIN_ERROR",
                    reason: "Invalid email message",
                    failedAt: "2026-12-11T07:00:00Z",
                },
            }).success,
        ).toBe(true);
    });
});
