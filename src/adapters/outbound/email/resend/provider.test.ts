import { afterEach, describe, expect, it, vi } from "vitest";

import { ResendProvider } from "@/adapters/outbound/email/resend/provider";
import { ProviderError } from "@/application/errors/provider";
import type { EmailMessage } from "@/domain/entities/message";
import { EmailAddress } from "@/domain/value-objects/address";

function createMessage(): EmailMessage {
    return {
        id: JSON.stringify(["auth-service", "req-1"]),
        to: EmailAddress.create("user@example.com"),
        subject: "Verify your account",
        html: "<p>Hello</p>",
        text: "Hello",
    };
}

describe("ResendProvider", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("should send email with deterministic SHA-256 Idempotency-Key", async () => {
        const fetchMock = vi.fn().mockImplementation(async () =>
            new Response(JSON.stringify({ id: "re_msg_1" }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            }),
        );
        vi.stubGlobal("fetch", fetchMock);

        const provider = new ResendProvider({
            apiKey: "re_test_key",
            from: "noreply@example.com",
            timeoutMs: 5_000,
        });

        const first = await provider.send(createMessage());
        const second = await provider.send(createMessage());

        expect(first).toEqual({ messageId: "re_msg_1", provider: "resend" });
        expect(second).toEqual({ messageId: "re_msg_1", provider: "resend" });

        const firstHeaders = (fetchMock.mock.calls[0]?.[1] as RequestInit)
            .headers as Record<string, string>;
        const secondHeaders = (fetchMock.mock.calls[1]?.[1] as RequestInit)
            .headers as Record<string, string>;

        expect(firstHeaders["Idempotency-Key"]).toMatch(/^[0-9a-f]{64}$/);
        expect(firstHeaders["Idempotency-Key"]).toBe(
            secondHeaders["Idempotency-Key"],
        );
    });

    it("should classify HTTP 429 with Retry-After as retryable", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue(
                new Response("Too Many Requests", {
                    status: 429,
                    headers: { "Retry-After": "12" },
                }),
            ),
        );

        const provider = new ResendProvider({
            apiKey: "re_test_key",
            from: "noreply@example.com",
            timeoutMs: 5_000,
        });

        try {
            await provider.send(createMessage());
            expect.unreachable("Should have thrown ProviderError");
        } catch (error: unknown) {
            expect(error).toBeInstanceOf(ProviderError);
            const providerError = error as ProviderError;
            expect(providerError.retryable).toBe(true);
            expect(providerError.retryAfterMs).toBe(12_000);
        }
    });

    it("should classify HTTP 400 as permanent failure and HTTP 503 as retryable", async () => {
        const provider = new ResendProvider({
            apiKey: "re_test_key",
            from: "noreply@example.com",
            timeoutMs: 5_000,
        });

        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue(new Response("Bad Request", { status: 400 })),
        );
        await expect(provider.send(createMessage())).rejects.toMatchObject({
            name: "ProviderError",
            retryable: false,
        });

        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue(new Response("Unavailable", { status: 503 })),
        );
        await expect(provider.send(createMessage())).rejects.toMatchObject({
            name: "ProviderError",
            retryable: true,
        });
    });

    it("should distinguish retryable vs permanent HTTP 409 idempotency conflicts", async () => {
        const provider = new ResendProvider({
            apiKey: "re_test_key",
            from: "noreply@example.com",
            timeoutMs: 5_000,
        });

        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue(
                new Response(
                    JSON.stringify({ name: "concurrent_idempotent_requests" }),
                    { status: 409 },
                ),
            ),
        );
        await expect(provider.send(createMessage())).rejects.toMatchObject({
            name: "ProviderError",
            retryable: true,
        });

        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue(
                new Response(
                    JSON.stringify({ name: "invalid_idempotent_request" }),
                    { status: 409 },
                ),
            ),
        );
        await expect(provider.send(createMessage())).rejects.toMatchObject({
            name: "ProviderError",
            retryable: false,
        });
    });

    it("should classify network errors as retryable", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn().mockRejectedValue(new TypeError("Network failed")),
        );

        const provider = new ResendProvider({
            apiKey: "re_test_key",
            from: "noreply@example.com",
            timeoutMs: 5_000,
        });

        await expect(provider.send(createMessage())).rejects.toMatchObject({
            name: "ProviderError",
            retryable: true,
        });
    });
});
