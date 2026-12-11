import { describe, expect, it } from "vitest";

import { hashPayload } from "@/shared/hash/payload";

describe("hashPayload", () => {
    it("should produce identical hashes regardless of object key order", async () => {
        const a = await hashPayload({
            to: "user@example.com",
            template: "verify-email",
            variables: { otp: "123456", name: "Alice" },
        });
        const b = await hashPayload({
            variables: { name: "Alice", otp: "123456" },
            template: "verify-email",
            to: "user@example.com",
        });

        expect(a).toBe(b);
        expect(a).toMatch(/^[0-9a-f]{64}$/);
    });

    it("should produce different hashes for different payloads", async () => {
        const a = await hashPayload({ to: "a@example.com", template: "v1" });
        const b = await hashPayload({ to: "b@example.com", template: "v1" });

        expect(a).not.toBe(b);
    });
});
