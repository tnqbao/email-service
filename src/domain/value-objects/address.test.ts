import { describe, expect, it } from "vitest";

import { DomainError } from "@/domain/errors/domain";
import { EmailAddress } from "@/domain/value-objects/address";

describe("EmailAddress", () => {
    it("should normalize and accept valid email addresses", () => {
        const address = EmailAddress.create("  user@example.com  ");
        expect(address.value).toBe("user@example.com");
        expect(address.toString()).toBe("user@example.com");
    });

    it("should reject invalid email addresses with DomainError", () => {
        expect(() => EmailAddress.create("")).toThrow(DomainError);
        expect(() => EmailAddress.create("invalid")).toThrow(DomainError);
        expect(() => EmailAddress.create("user@domain")).toThrow(DomainError);
        expect(() => EmailAddress.create("user name@example.com")).toThrow(
            DomainError,
        );
    });
});
