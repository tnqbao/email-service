import { describe, expect, it } from "vitest";

import { InMemoryMetricsRecorder } from "@/shared/metrics/metrics";

describe("InMemoryMetricsRecorder", () => {
    it("should track counters, gauges, and latency summaries", () => {
        const metrics = new InMemoryMetricsRecorder();

        metrics.incrementReceived(3);
        metrics.incrementActiveClaims();
        metrics.incrementActiveClaims();
        metrics.decrementActiveClaims();
        metrics.incrementSucceeded();
        metrics.incrementPermanentFailure();
        metrics.incrementRetry();
        metrics.incrementDuplicate();
        metrics.incrementDeadLetter();
        metrics.recordProviderLatency(120);
        metrics.recordProviderLatency(80);
        metrics.recordProcessingLatency(150);

        expect(metrics.snapshot()).toEqual({
            messagesReceived: 3,
            processingSucceeded: 1,
            permanentFailures: 1,
            retryAttempts: 1,
            duplicateRequests: 1,
            deadLetterMessages: 1,
            activeClaims: 1,
            providerLatencyMs: { count: 2, totalMs: 200, maxMs: 120 },
            processingLatencyMs: { count: 1, totalMs: 150, maxMs: 150 },
        });
    });
});
