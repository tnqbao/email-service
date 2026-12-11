export interface RetryPolicyConfig {
    readonly maxAttempts: number;
    readonly baseDelayMs: number;
    readonly maxDelayMs: number;
    readonly jitter: boolean;
}

export class RetryPolicy {
    private readonly random: () => number;

    constructor(
        private readonly config: RetryPolicyConfig,
        random: () => number = Math.random,
    ) {
        if (
            !Number.isSafeInteger(config.maxAttempts) ||
            config.maxAttempts < 1
        ) {
            throw new RangeError("maxAttempts must be a positive integer");
        }

        if (
            !Number.isSafeInteger(config.baseDelayMs) ||
            config.baseDelayMs < 0
        ) {
            throw new RangeError(
                "baseDelayMs must be a non-negative integer",
            );
        }

        if (
            !Number.isSafeInteger(config.maxDelayMs) ||
            config.maxDelayMs < config.baseDelayMs
        ) {
            throw new RangeError(
                "maxDelayMs must be greater than or equal to baseDelayMs",
            );
        }

        this.random = random;
    }

    shouldRetry(attempt: number, retryable: boolean): boolean {
        if (!retryable) {
            return false;
        }

        return attempt < this.config.maxAttempts;
    }

    calculateDelayMs(attempt: number, retryAfterMs?: number): number {
        const normalizedAttempt = Math.max(1, Math.floor(attempt));
        const exponential = Math.min(
            this.config.maxDelayMs,
            this.config.baseDelayMs * Math.pow(2, normalizedAttempt - 1),
        );

        let delay = exponential;

        if (this.config.jitter && delay > 0) {
            // Equal jitter: [delay / 2, delay] to prevent synchronized retry storms
            const half = delay / 2;
            delay = Math.floor(half + this.random() * half);
        }

        if (
            retryAfterMs !== undefined &&
            Number.isFinite(retryAfterMs) &&
            retryAfterMs > 0
        ) {
            delay = Math.min(
                this.config.maxDelayMs,
                Math.max(delay, Math.floor(retryAfterMs)),
            );
        }

        return Math.max(0, Math.min(this.config.maxDelayMs, delay));
    }

    calculateDelaySeconds(attempt: number, retryAfterMs?: number): number {
        return Math.ceil(this.calculateDelayMs(attempt, retryAfterMs) / 1000);
    }
}
