export interface RetryPolicyConfig {
    readonly maxAttempts: number;
    readonly baseDelayMs: number;
    readonly maxDelayMs: number;
    readonly jitter: boolean;
}

const MIN_ATTEMPTS = 1;
const MIN_DELAY_MS = 0;
const EXPONENTIAL_BACKOFF_BASE = 2;
const EQUAL_JITTER_DIVISOR = 2;
const MILLISECONDS_PER_SECOND = 1_000;

export class RetryPolicy {
    private readonly random: () => number;

    constructor(
        private readonly config: RetryPolicyConfig,
        random: () => number = Math.random,
    ) {
        if (
            !Number.isSafeInteger(config.maxAttempts) ||
            config.maxAttempts < MIN_ATTEMPTS
        ) {
            throw new RangeError("maxAttempts must be a positive integer");
        }

        if (
            !Number.isSafeInteger(config.baseDelayMs) ||
            config.baseDelayMs < MIN_DELAY_MS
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
        const normalizedAttempt = Math.max(MIN_ATTEMPTS, Math.floor(attempt));
        const exponent = normalizedAttempt - MIN_ATTEMPTS;
        const exponential = Math.min(
            this.config.maxDelayMs,
            this.config.baseDelayMs * Math.pow(EXPONENTIAL_BACKOFF_BASE, exponent),
        );

        const jittered = this.applyJitter(exponential);
        const withRetryAfter = this.applyRetryAfter(jittered, retryAfterMs);

        return Math.max(
            MIN_DELAY_MS,
            Math.min(this.config.maxDelayMs, withRetryAfter),
        );
    }

    calculateDelaySeconds(attempt: number, retryAfterMs?: number): number {
        return Math.ceil(
            this.calculateDelayMs(attempt, retryAfterMs) /
                MILLISECONDS_PER_SECOND,
        );
    }

    private applyJitter(delayMs: number): number {
        if (!this.config.jitter || delayMs <= MIN_DELAY_MS) {
            return delayMs;
        }

        const half = delayMs / EQUAL_JITTER_DIVISOR;
        return Math.floor(half + this.random() * half);
    }

    private applyRetryAfter(delayMs: number, retryAfterMs?: number): number {
        if (
            retryAfterMs === undefined ||
            !Number.isFinite(retryAfterMs) ||
            retryAfterMs <= MIN_DELAY_MS
        ) {
            return delayMs;
        }

        return Math.min(
            this.config.maxDelayMs,
            Math.max(delayMs, Math.floor(retryAfterMs)),
        );
    }
}
