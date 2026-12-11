import { describe, expect, it } from "vitest";

import { RetryPolicy } from "@/shared/retry/policy";

describe("RetryPolicy", () => {
    it("should reject invalid policy configuration", () => {
        expect(
            () =>
                new RetryPolicy({
                    maxAttempts: 0,
                    baseDelayMs: 1000,
                    maxDelayMs: 10_000,
                    jitter: false,
                }),
        ).toThrow(RangeError);

        expect(
            () =>
                new RetryPolicy({
                    maxAttempts: 3,
                    baseDelayMs: 10_000,
                    maxDelayMs: 5_000,
                    jitter: false,
                }),
        ).toThrow(RangeError);
    });

    it("should enforce maxAttempts and retryable flag", () => {
        const policy = new RetryPolicy({
            maxAttempts: 3,
            baseDelayMs: 1_000,
            maxDelayMs: 60_000,
            jitter: false,
        });

        expect(policy.shouldRetry(1, true)).toBe(true);
        expect(policy.shouldRetry(2, true)).toBe(true);
        expect(policy.shouldRetry(3, true)).toBe(false);
        expect(policy.shouldRetry(1, false)).toBe(false);
    });

    it("should calculate exponential backoff capped at maxDelayMs", () => {
        const policy = new RetryPolicy({
            maxAttempts: 5,
            baseDelayMs: 1_000,
            maxDelayMs: 5_000,
            jitter: false,
        });

        expect(policy.calculateDelayMs(1)).toBe(1_000);
        expect(policy.calculateDelayMs(2)).toBe(2_000);
        expect(policy.calculateDelayMs(3)).toBe(4_000);
        expect(policy.calculateDelayMs(4)).toBe(5_000);
        expect(policy.calculateDelaySeconds(2)).toBe(2);
    });

    it("should apply jitter when enabled", () => {
        const policyMin = new RetryPolicy(
            {
                maxAttempts: 5,
                baseDelayMs: 2_000,
                maxDelayMs: 60_000,
                jitter: true,
            },
            () => 0,
        );
        const policyMax = new RetryPolicy(
            {
                maxAttempts: 5,
                baseDelayMs: 2_000,
                maxDelayMs: 60_000,
                jitter: true,
            },
            () => 0.999,
        );

        expect(policyMin.calculateDelayMs(1)).toBe(1_000);
        expect(policyMax.calculateDelayMs(1)).toBe(1_999);
    });

    it("should respect provider Retry-After capped at maxDelayMs", () => {
        const policy = new RetryPolicy({
            maxAttempts: 5,
            baseDelayMs: 1_000,
            maxDelayMs: 30_000,
            jitter: false,
        });

        expect(policy.calculateDelayMs(1, 15_000)).toBe(15_000);
        expect(policy.calculateDelayMs(1, 120_000)).toBe(30_000);
        expect(policy.calculateDelayMs(3, 2_000)).toBe(4_000);
    });
});
