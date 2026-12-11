import { Domain } from "../errors/domain";

export class EmailAddress {
    private constructor(public readonly value: string) {}

    static create(value: string): EmailAddress {
        const normalized = value.trim();

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
            throw new Domain("Invalid email address");
        }

        return new EmailAddress(normalized);
    }

    toString(): string {
        return this.value;
    }
}