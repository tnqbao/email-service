export class ProviderError extends Error {
    constructor(
        message: string,
        public readonly provider: string,
        public readonly retryable = false,
        public readonly retryAfterMs?: number,
    ) {
        super(message);
        this.name = "ProviderError";
    }
}
