import { DomainError } from "../errors/domain.error";

export class EmailAddress {
    private constructor(public readonly value: string) {}

    static create(value: string): EmailAddress {
        const normalized = value.trim();

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
            throw new DomainError("Invalid email address");
        }

        return new EmailAddress(normalized);
    }

    toString(): string {
        return this.value;
    }
}