export class IdempotencyConflictError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "IdempotencyConflictError";
    }
}

export class ClaimInProgressError extends Error {
    constructor(
        message: string,
        public readonly leaseExpiresAt: number,
    ) {
        super(message);
        this.name = "ClaimInProgressError";
    }
}

export class StaleClaimError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "StaleClaimError";
    }
}
