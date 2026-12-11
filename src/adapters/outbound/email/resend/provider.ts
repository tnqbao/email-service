import { z } from "zod";

import type {
    EmailProvider,
    SendResult,
} from "../../../../application/ports/provider";

import type {
    EmailMessage,
} from "../../../../domain/entities/message";

import {
    ProviderError,
} from "../../../../application/errors/provider";

export interface ResendConfig {
    readonly apiKey: string;
    readonly from: string;
    readonly timeoutMs: number;
}

const responseSchema = z.object({
    id: z.string().min(1),
});

export class ResendProvider implements EmailProvider {
    private static readonly NAME = "resend";

    private static readonly ENDPOINT =
        "https://api.resend.com/emails";

    constructor(
        private readonly config: ResendConfig,
    ) {}

    async send(message: EmailMessage): Promise<SendResult> {
        const idempotencyKey = await this.createKey(message.id);

        let response: Response;

        try {
            response = await fetch(ResendProvider.ENDPOINT, {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${this.config.apiKey}`,
                    "Content-Type": "application/json",
                    "Idempotency-Key": idempotencyKey,
                },
                body: JSON.stringify({
                    from: this.config.from,
                    to: [message.to.value],
                    subject: message.subject,
                    html: message.html,
                    text: message.text,
                }),
                signal: AbortSignal.timeout(
                    this.config.timeoutMs,
                ),
            });
        } catch {
            throw new ProviderError(
                "Failed to connect to provider",
                ResendProvider.NAME,
                true,
            );
        }

        if (!response.ok) {
            const retryable =
                response.status === 408 ||
                response.status === 429 ||
                response.status >= 500;

            throw new ProviderError(
                `Provider returned HTTP ${response.status}`,
                ResendProvider.NAME,
                retryable,
            );
        }

        let data: unknown;

        try {
            data = await response.json();
        } catch {
            throw new ProviderError(
                "Invalid provider response",
                ResendProvider.NAME,
                true,
            );
        }

        const result = responseSchema.safeParse(data);

        if (!result.success) {
            throw new ProviderError(
                "Unexpected provider response",
                ResendProvider.NAME,
                true,
            );
        }

        return {
            messageId: result.data.id,
            provider: ResendProvider.NAME,
        };
    }

    private async createKey(id: string): Promise<string> {
        const bytes = new TextEncoder().encode(id);

        const hash = await crypto.subtle.digest(
            "SHA-256",
            bytes,
        );

        return Array.from(new Uint8Array(hash))
            .map(byte => byte.toString(16).padStart(2, "0"))
            .join("");
    }
}