export interface LatencySummary {
    readonly count: number;
    readonly totalMs: number;
    readonly maxMs: number;
}

export interface MetricsSnapshot {
    readonly messagesReceived: number;
    readonly processingSucceeded: number;
    readonly permanentFailures: number;
    readonly retryAttempts: number;
    readonly duplicateRequests: number;
    readonly deadLetterMessages: number;
    readonly activeClaims: number;
    readonly providerLatencyMs: LatencySummary;
    readonly processingLatencyMs: LatencySummary;
}

export interface MetricsRecorder {
    incrementReceived(count?: number): void;
    incrementSucceeded(): void;
    incrementPermanentFailure(): void;
    incrementRetry(): void;
    incrementDuplicate(): void;
    incrementDeadLetter(): void;
    incrementActiveClaims(): void;
    decrementActiveClaims(): void;
    recordProviderLatency(durationMs: number): void;
    recordProcessingLatency(durationMs: number): void;
    snapshot(): MetricsSnapshot;
}

interface MutableLatency {
    count: number;
    totalMs: number;
    maxMs: number;
}

export class InMemoryMetricsRecorder implements MetricsRecorder {
    private messagesReceived = 0;
    private processingSucceeded = 0;
    private permanentFailures = 0;
    private retryAttempts = 0;
    private duplicateRequests = 0;
    private deadLetterMessages = 0;
    private activeClaims = 0;
    private readonly providerLatency: MutableLatency = {
        count: 0,
        totalMs: 0,
        maxMs: 0,
    };
    private readonly processingLatency: MutableLatency = {
        count: 0,
        totalMs: 0,
        maxMs: 0,
    };

    incrementReceived(count = 1): void {
        this.messagesReceived += count;
    }

    incrementSucceeded(): void {
        this.processingSucceeded++;
    }

    incrementPermanentFailure(): void {
        this.permanentFailures++;
    }

    incrementRetry(): void {
        this.retryAttempts++;
    }

    incrementDuplicate(): void {
        this.duplicateRequests++;
    }

    incrementDeadLetter(): void {
        this.deadLetterMessages++;
    }

    incrementActiveClaims(): void {
        this.activeClaims++;
    }

    decrementActiveClaims(): void {
        this.activeClaims = Math.max(0, this.activeClaims - 1);
    }

    recordProviderLatency(durationMs: number): void {
        const safe = Math.max(0, durationMs);
        this.providerLatency.count++;
        this.providerLatency.totalMs += safe;
        this.providerLatency.maxMs = Math.max(
            this.providerLatency.maxMs,
            safe,
        );
    }

    recordProcessingLatency(durationMs: number): void {
        const safe = Math.max(0, durationMs);
        this.processingLatency.count++;
        this.processingLatency.totalMs += safe;
        this.processingLatency.maxMs = Math.max(
            this.processingLatency.maxMs,
            safe,
        );
    }

    snapshot(): MetricsSnapshot {
        return {
            messagesReceived: this.messagesReceived,
            processingSucceeded: this.processingSucceeded,
            permanentFailures: this.permanentFailures,
            retryAttempts: this.retryAttempts,
            duplicateRequests: this.duplicateRequests,
            deadLetterMessages: this.deadLetterMessages,
            activeClaims: this.activeClaims,
            providerLatencyMs: { ...this.providerLatency },
            processingLatencyMs: { ...this.processingLatency },
        };
    }
}
