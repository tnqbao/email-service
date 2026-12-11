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
    readonly endpoint?: string;
}

const HTTP_STATUS = {
    REQUEST_TIMEOUT: 408,
    CONFLICT: 409,
    TOO_MANY_REQUESTS: 429,
    INTERNAL_SERVER_ERROR: 500,
} as const;

const RESEND_PERMANENT_CONFLICT_NAME = "invalid_idempotent_request";
const DEFAULT_RESEND_ENDPOINT = "https://api.resend.com/emails";
const MILLISECONDS_PER_SECOND = 1_000;
const HEX_RADIX = 16;
const HEX_BYTE_WIDTH = 2;
const DIGITS_ONLY_REGEX = /^\d+$/;

const responseSchema = z.object({
    id: z.string().min(1),
});

const errorBodySchema = z.object({
    name: z.string().optional(),
    message: z.string().optional(),
});

function parseRetryAfterMs(headerValue: string | null): number | undefined {
    if (!headerValue) {
        return undefined;
    }

    const trimmed = headerValue.trim();
    if (DIGITS_ONLY_REGEX.test(trimmed)) {
        return Number(trimmed) * MILLISECONDS_PER_SECOND;
    }

    const parsedDate = Date.parse(trimmed);
    if (Number.isNaN(parsedDate)) {
        return undefined;
    }

    return Math.max(0, parsedDate - Date.now());
}

export class ResendProvider implements EmailProvider {
    private static readonly NAME = "resend";
    private readonly endpoint: string;

    constructor(private readonly config: ResendConfig) {
        this.endpoint = config.endpoint ?? DEFAULT_RESEND_ENDPOINT;
    }

    async send(message: EmailMessage): Promise<SendResult> {
        const idempotencyKey = await this.createKey(message.id);
        const response = await this.executeRequest(message, idempotencyKey);

        if (!response.ok) {
            await this.throwHttpError(response);
        }

        const data = await this.parseJsonBody(response);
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

    private async executeRequest(
        message: EmailMessage,
        idempotencyKey: string,
    ): Promise<Response> {
        try {
            return await fetch(this.endpoint, {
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
                signal: AbortSignal.timeout(this.config.timeoutMs),
            });
        } catch {
            throw new ProviderError(
                "Failed to connect to provider",
                ResendProvider.NAME,
                true,
            );
        }
    }

    private async throwHttpError(response: Response): Promise<never> {
        const retryAfterMs = parseRetryAfterMs(
            response.headers.get("retry-after"),
        );
        const retryable = await this.isRetryableStatus(response);

        throw new ProviderError(
            `Provider returned HTTP ${response.status}`,
            ResendProvider.NAME,
            retryable,
            retryAfterMs,
        );
    }

    private async isRetryableStatus(response: Response): Promise<boolean> {
        if (response.status === HTTP_STATUS.CONFLICT) {
            return this.isRetryableConflict(response);
        }

        return (
            response.status === HTTP_STATUS.REQUEST_TIMEOUT ||
            response.status === HTTP_STATUS.TOO_MANY_REQUESTS ||
            response.status >= HTTP_STATUS.INTERNAL_SERVER_ERROR
        );
    }

    private async isRetryableConflict(response: Response): Promise<boolean> {
        try {
            const body: unknown = await response.json();
            const parsed = errorBodySchema.safeParse(body);
            const isPermanentMismatch =
                parsed.success &&
                parsed.data.name === RESEND_PERMANENT_CONFLICT_NAME;
            return !isPermanentMismatch;
        } catch {
            return true;
        }
    }

    private async parseJsonBody(response: Response): Promise<unknown> {
        try {
            return await response.json();
        } catch {
            throw new ProviderError(
                "Invalid provider response",
                ResendProvider.NAME,
                true,
            );
        }
    }

    private async createKey(id: string): Promise<string> {
        const bytes = new TextEncoder().encode(id);
        const hash = await crypto.subtle.digest("SHA-256", bytes);

        return Array.from(new Uint8Array(hash))
            .map(byte =>
                byte.toString(HEX_RADIX).padStart(HEX_BYTE_WIDTH, "0"),
            )
            .join("");
    }
}
