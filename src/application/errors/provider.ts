export class ProviderError extends Error {
    constructor(
        message: string,
        public readonly provider: string,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = "ProviderError";
    }
}
