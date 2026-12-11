import { describe, expect, it } from "vitest";

import {
    ConfigError,
    parseConfig,
    toPublicConfig,
} from "@/config/config";

describe("parseConfig", () => {
    it("should parse valid configuration with defaults", () => {
        const config = parseConfig({
            EMAIL_FROM: "noreply@example.com",
            RESEND_API_KEY: "re_test_123",
        });

        expect(config.public).toEqual({
            emailProvider: "resend",
            emailFrom: "noreply@example.com",
            requestTimeoutMs: 10_000,
            workerConcurrency: 5,
            leaseDurationMs: 60_000,
            serviceSource: "email-service",
            retry: {
                maxAttempts: 5,
                baseDelayMs: 5_000,
                maxDelayMs: 300_000,
                jitter: true,
            },
            logging: {
                level: "info",
                enabled: true,
            },
        });
        expect(config.secrets.resendApiKey).toBe("re_test_123");
    });

    it("should parse explicit string numeric and boolean values", () => {
        const config = parseConfig({
            EMAIL_PROVIDER: "resend",
            EMAIL_FROM: "noreply@example.com",
            RESEND_API_KEY: "re_secret",
            REQUEST_TIMEOUT_MS: "15000",
            WORKER_CONCURRENCY: "8",
            RETRY_MAX_ATTEMPTS: "3",
            RETRY_BASE_DELAY_MS: "2000",
            RETRY_MAX_DELAY_MS: "60000",
            RETRY_JITTER: "false",
            LOG_LEVEL: "debug",
            LOG_ENABLED: "0",
            LEASE_DURATION_MS: "30000",
            SERVICE_SOURCE: "custom-email-svc",
        });

        expect(config.public.workerConcurrency).toBe(8);
        expect(config.public.retry.jitter).toBe(false);
        expect(config.public.logging.enabled).toBe(false);
        expect(config.public.logging.level).toBe("debug");
        expect(config.public.serviceSource).toBe("custom-email-svc");
    });

    it("should reject missing RESEND_API_KEY when provider is resend", () => {
        expect(() =>
            parseConfig({
                EMAIL_PROVIDER: "resend",
                EMAIL_FROM: "noreply@example.com",
            }),
        ).toThrow(ConfigError);
    });

    it("should reject malformed numeric values", () => {
        expect(() =>
            parseConfig({
                EMAIL_FROM: "noreply@example.com",
                RESEND_API_KEY: "re_secret",
                WORKER_CONCURRENCY: "5abc",
            }),
        ).toThrow(ConfigError);

        expect(() =>
            parseConfig({
                EMAIL_FROM: "noreply@example.com",
                RESEND_API_KEY: "re_secret",
                REQUEST_TIMEOUT_MS: "12.5",
            }),
        ).toThrow(ConfigError);

        expect(() =>
            parseConfig({
                EMAIL_FROM: "noreply@example.com",
                RESEND_API_KEY: "re_secret",
                WORKER_CONCURRENCY: "0",
            }),
        ).toThrow(ConfigError);
    });

    it("should reject malformed boolean values", () => {
        expect(() =>
            parseConfig({
                EMAIL_FROM: "noreply@example.com",
                RESEND_API_KEY: "re_secret",
                RETRY_JITTER: "yes",
            }),
        ).toThrow(ConfigError);

        expect(() =>
            parseConfig({
                EMAIL_FROM: "noreply@example.com",
                RESEND_API_KEY: "re_secret",
                LOG_ENABLED: "notabool",
            }),
        ).toThrow(ConfigError);
    });

    it("should reject RETRY_MAX_DELAY_MS less than RETRY_BASE_DELAY_MS", () => {
        expect(() =>
            parseConfig({
                EMAIL_FROM: "noreply@example.com",
                RESEND_API_KEY: "re_secret",
                RETRY_BASE_DELAY_MS: "10000",
                RETRY_MAX_DELAY_MS: "5000",
            }),
        ).toThrow(ConfigError);
    });

    it("should expose public config without secrets", () => {
        const config = parseConfig({
            EMAIL_FROM: "noreply@example.com",
            RESEND_API_KEY: "re_super_secret",
        });

        const pub = toPublicConfig(config);
        expect(JSON.stringify(pub)).not.toContain("re_super_secret");
    });
});
