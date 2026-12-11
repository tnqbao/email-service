import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it, vi } from "vitest";

import { D1EmailRepository } from "@/adapters/outbound/persistence/d1/repository";
import { createSqliteD1Adapter } from "../../../tests/helpers/sqlite-d1";
import type { SendCommand } from "@/application/commands/send";
import {
    ClaimInProgressError,
    IdempotencyConflictError,
    StaleClaimError,
} from "@/application/errors/idempotency";
import { ProviderError } from "@/application/errors/provider";
import type { EmailProvider } from "@/application/ports/provider";
import type { TemplateRenderer } from "@/application/ports/renderer";
import type { EmailRepository } from "@/application/ports/repository";
import { SendUseCase } from "@/application/use-cases/send";

const migration0001 = readFileSync(
    fileURLToPath(
        new URL(
            "../../adapters/outbound/persistence/d1/migrations/0001_init.sql",
            import.meta.url,
        ),
    ),
    "utf8",
);

function createCommand(overrides: Partial<SendCommand> = {}): SendCommand {
    return {
        requestSource: "auth-service",
        requestId: "req-100",
        to: "user@example.com",
        template: "verify-email",
        variables: { name: "Alice", otp: "123456" },
        ...overrides,
    };
}

function createMockRenderer(): TemplateRenderer {
    return {
        render: vi.fn().mockResolvedValue({
            subject: "Verify your account",
            html: "<p>Hello Alice</p>",
            text: "Hello Alice",
        }),
    };
}

describe("SendUseCase with persistent idempotency", () => {
    it("should deduplicate already sent requests without calling provider again", async () => {
        const repo = new D1EmailRepository(
            createSqliteD1Adapter([migration0001]),
        );
        const send = vi.fn().mockResolvedValue({
            provider: "resend",
            messageId: "msg-1",
        });
        const provider: EmailProvider = { send };
        const useCase = new SendUseCase(provider, createMockRenderer(), repo);

        const first = await useCase.execute(createCommand());
        const second = await useCase.execute(createCommand());

        expect(first).toEqual({ provider: "resend", messageId: "msg-1" });
        expect(second).toEqual({ provider: "resend", messageId: "msg-1" });
        expect(send).toHaveBeenCalledTimes(1);
    });

    it("should throw ClaimInProgressError on concurrent active claim", async () => {
        const repo = new D1EmailRepository(
            createSqliteD1Adapter([migration0001]),
        );

        let releaseProvider!: () => void;
        const providerGate = new Promise<void>(resolve => {
            releaseProvider = resolve;
        });

        const provider: EmailProvider = {
            send: vi.fn().mockImplementation(async () => {
                await providerGate;
                return { provider: "resend", messageId: "msg-2" };
            }),
        };

        const useCase = new SendUseCase(provider, createMockRenderer(), repo, {
            now: () => 10_000,
            leaseDurationMs: 60_000,
        });

        const firstRun = useCase.execute(createCommand());
        await new Promise<void>(resolve => setTimeout(resolve, 10));

        await expect(useCase.execute(createCommand())).rejects.toThrow(
            ClaimInProgressError,
        );

        releaseProvider();
        await expect(firstRun).resolves.toEqual({
            provider: "resend",
            messageId: "msg-2",
        });
    });

    it("should recover expired lease and reject stale owner completion", async () => {
        const repo = new D1EmailRepository(
            createSqliteD1Adapter([migration0001]),
        );

        let currentTime = 1_000;
        let ownerCounter = 0;

        let releaseFirst!: () => void;
        const firstGate = new Promise<void>(resolve => {
            releaseFirst = resolve;
        });

        const send = vi
            .fn()
            .mockImplementationOnce(async () => {
                await firstGate;
                return { provider: "resend", messageId: "msg-stale" };
            })
            .mockResolvedValueOnce({
                provider: "resend",
                messageId: "msg-fresh",
            });

        const useCase = new SendUseCase({ send }, createMockRenderer(), repo, {
            now: () => currentTime,
            leaseDurationMs: 5_000,
            generateOwnerId: () => `owner-${++ownerCounter}`,
        });

        const firstRun = useCase.execute(createCommand());
        await new Promise<void>(resolve => setTimeout(resolve, 10));

        // Advance past lease expiration
        currentTime = 10_000;
        const secondResult = await useCase.execute(createCommand());
        expect(secondResult).toEqual({
            provider: "resend",
            messageId: "msg-fresh",
        });

        // Release stale owner -> must fail with StaleClaimError
        releaseFirst();
        await expect(firstRun).rejects.toThrow(StaleClaimError);
    });

    it("should allow retry after temporary provider failure", async () => {
        const repo = new D1EmailRepository(
            createSqliteD1Adapter([migration0001]),
        );

        const send = vi
            .fn()
            .mockRejectedValueOnce(new ProviderError("HTTP 503", "resend", true))
            .mockResolvedValueOnce({
                provider: "resend",
                messageId: "msg-retry-ok",
            });

        const useCase = new SendUseCase({ send }, createMockRenderer(), repo);

        await expect(useCase.execute(createCommand())).rejects.toThrow(
            ProviderError,
        );

        const second = await useCase.execute(createCommand());
        expect(second).toEqual({
            provider: "resend",
            messageId: "msg-retry-ok",
        });
        expect(send).toHaveBeenCalledTimes(2);
    });

    it("should propagate persistence failure after provider acceptance", async () => {
        const repo: EmailRepository = {
            claim: vi.fn().mockResolvedValue({
                status: "claimed",
                ownerId: "owner-1",
                attemptCount: 1,
            }),
            markSent: vi
                .fn()
                .mockRejectedValue(new Error("D1 write timeout")),
            markRetryableFailed: vi.fn().mockResolvedValue("updated"),
            markFailed: vi.fn().mockResolvedValue("updated"),
        };

        const provider: EmailProvider = {
            send: vi.fn().mockResolvedValue({
                provider: "resend",
                messageId: "msg-accepted",
            }),
        };

        const useCase = new SendUseCase(provider, createMockRenderer(), repo);

        await expect(useCase.execute(createCommand())).rejects.toThrow(
            "D1 write timeout",
        );
        expect(provider.send).toHaveBeenCalledTimes(1);
    });

    it("should throw IdempotencyConflictError when payload differs for same request identity", async () => {
        const repo = new D1EmailRepository(
            createSqliteD1Adapter([migration0001]),
        );
        const send = vi.fn().mockResolvedValue({
            provider: "resend",
            messageId: "msg-1",
        });

        const useCase = new SendUseCase({ send }, createMockRenderer(), repo);

        await useCase.execute(createCommand({ to: "alice@example.com" }));

        await expect(
            useCase.execute(createCommand({ to: "bob@example.com" })),
        ).rejects.toThrow(IdempotencyConflictError);
        expect(send).toHaveBeenCalledTimes(1);
    });
});
