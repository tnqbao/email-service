import { describe, expect, it } from "vitest";

import { StructuredLogger } from "@/shared/logger/logger";

describe("StructuredLogger", () => {
    it("should emit structured JSON respecting log levels", () => {
        const lines: string[] = [];
        const logger = new StructuredLogger({
            level: "warn",
            enabled: true,
            sink: line => lines.push(line),
            now: () => new Date("2026-12-11T09:00:00.000Z"),
        });

        logger.debug("ignored debug");
        logger.info("ignored info");
        logger.warn("retry scheduled", {
            requestId: "req-1",
            requestSource: "auth-service",
            provider: "resend",
            status: "retry",
            attempt: 2,
            durationMs: 42,
            errorCode: "PROVIDER_ERROR",
        });

        expect(lines).toHaveLength(1);
        expect(JSON.parse(lines[0] ?? "{}")).toEqual({
            timestamp: "2026-12-11T09:00:00.000Z",
            level: "warn",
            message: "retry scheduled",
            requestId: "req-1",
            requestSource: "auth-service",
            provider: "resend",
            status: "retry",
            attempt: 2,
            durationMs: 42,
            errorCode: "PROVIDER_ERROR",
        });
    });

    it("should strip sensitive fields such as api keys, OTPs, tokens, and email content", () => {
        const lines: string[] = [];
        const logger = new StructuredLogger({
            level: "info",
            enabled: true,
            sink: line => lines.push(line),
            now: () => new Date("2026-12-11T09:00:00.000Z"),
        });

        logger.info("processed", {
            requestId: "req-2",
            apiKey: "re_secret_123",
            otp: "999888",
            token: "jwt_secret",
            variables: { otp: "999888" },
            html: "<p>Secret</p>",
            to: "alice@example.com",
        });

        const output = lines[0] ?? "";
        expect(output).toContain("req-2");
        expect(output).not.toContain("re_secret_123");
        expect(output).not.toContain("999888");
        expect(output).not.toContain("jwt_secret");
        expect(output).not.toContain("<p>Secret</p>");
        expect(output).not.toContain("alice@example.com");
    });

    it("should emit nothing when disabled", () => {
        const lines: string[] = [];
        const logger = new StructuredLogger({
            level: "debug",
            enabled: false,
            sink: line => lines.push(line),
        });

        logger.error("critical");
        expect(lines).toHaveLength(0);
    });
});
