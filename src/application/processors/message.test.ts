import { describe, expect, it, vi } from "vitest";

import { DomainError } from "@/domain/errors/domain";
import { ProviderError } from "@/application/errors/provider";
import { RendererError } from "@/application/errors/renderer";
import { MessageProcessor } from "@/application/processors/message";
import type { SendUseCase } from "@/application/use-cases/send";

function createValidEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        specversion: "1.0",
        id: "req-123",
        source: "auth-service",
        type: "email.send.requested",
        time: "2026-12-11T07:00:00Z",
        datacontenttype: "application/json",
        data: {
            to: "user@example.com",
            template: "verify-email",
            variables: {
                name: "Alice",
                otp: "123456",
            },
        },
        ...overrides,
    };
}

describe("MessageProcessor", () => {
    it("should process a valid event and return success", async () => {
        const execute = vi.fn().mockResolvedValue({
            messageId: "msg-001",
            provider: "resend",
        });

        const processor = new MessageProcessor({
            execute,
        } as unknown as SendUseCase);

        const result = await processor.process(createValidEvent());

        expect(execute).toHaveBeenCalledTimes(1);
        expect(execute).toHaveBeenCalledWith({
            requestId: "req-123",
            requestSource: "auth-service",
            to: "user@example.com",
            template: "verify-email",
            variables: {
                name: "Alice",
                otp: "123456",
            },
        });
        expect(result).toEqual({
            status: "success",
            result: {
                messageId: "msg-001",
                provider: "resend",
            },
        });
    });

    it("should fail on invalid payload without calling SendUseCase", async () => {
        const execute = vi.fn();
        const processor = new MessageProcessor({
            execute,
        } as unknown as SendUseCase);

        const result = await processor.process({ invalid: true });

        expect(execute).not.toHaveBeenCalled();
        expect(result).toEqual({
            status: "failed",
            code: "INVALID_EVENT",
            reason: "Invalid email request event",
        });
    });

    it("should fail on unsupported event type without calling SendUseCase", async () => {
        const execute = vi.fn();
        const processor = new MessageProcessor({
            execute,
        } as unknown as SendUseCase);

        const result = await processor.process(
            createValidEvent({ type: "email.other.event" }),
        );

        expect(execute).not.toHaveBeenCalled();
        expect(result).toEqual({
            status: "failed",
            code: "INVALID_EVENT",
            reason: "Invalid email request event",
        });
    });

    it("should return retry on retryable provider failure", async () => {
        const execute = vi.fn().mockRejectedValue(
            new ProviderError("Rate limited", "resend", true),
        );
        const processor = new MessageProcessor({
            execute,
        } as unknown as SendUseCase);

        const result = await processor.process(createValidEvent());

        expect(result).toEqual({
            status: "retry",
            code: "PROVIDER_ERROR",
            reason: "Email provider request failed",
        });
    });

    it("should return failed on permanent provider failure", async () => {
        const execute = vi.fn().mockRejectedValue(
            new ProviderError("HTTP 400 with sensitive key sk_123", "resend", false),
        );
        const processor = new MessageProcessor({
            execute,
        } as unknown as SendUseCase);

        const result = await processor.process(createValidEvent());

        expect(result).toEqual({
            status: "failed",
            code: "PROVIDER_ERROR",
            reason: "Email provider request failed",
        });
    });

    it("should return failed on template rendering failure", async () => {
        const execute = vi.fn().mockRejectedValue(
            new RendererError("Template not found"),
        );
        const processor = new MessageProcessor({
            execute,
        } as unknown as SendUseCase);

        const result = await processor.process(createValidEvent());

        expect(result).toEqual({
            status: "failed",
            code: "RENDERER_ERROR",
            reason: "Failed to render email template",
        });
    });

    it("should return failed on domain validation failure", async () => {
        const execute = vi.fn().mockRejectedValue(
            new DomainError("Invalid email address"),
        );
        const processor = new MessageProcessor({
            execute,
        } as unknown as SendUseCase);

        const result = await processor.process(createValidEvent());

        expect(result).toEqual({
            status: "failed",
            code: "DOMAIN_ERROR",
            reason: "Invalid email message",
        });
    });

    it("should return retry on unexpected internal failure", async () => {
        const execute = vi.fn().mockRejectedValue(
            new Error("Database socket closed with secret token"),
        );
        const processor = new MessageProcessor({
            execute,
        } as unknown as SendUseCase);

        const result = await processor.process(createValidEvent());

        expect(result).toEqual({
            status: "retry",
            code: "INTERNAL_ERROR",
            reason: "Unexpected processing error",
        });
    });
});
