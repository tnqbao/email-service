import type { Queue } from "@cloudflare/workers-types";

import type {
    TerminalFailureHandler,
    TerminalFailureRecord,
} from "./consumer";

export interface DeadLetterMessage {
    readonly queueMessageId: string;
    readonly requestSource?: string;
    readonly requestId?: string;
    readonly eventType?: string;
    readonly attempts: number;
    readonly code: string;
    readonly reason: string;
    readonly failedAt: string;
}

function extractSafeIdentity(body: unknown): {
    readonly requestSource?: string;
    readonly requestId?: string;
    readonly eventType?: string;
} {
    if (body === null || typeof body !== "object") {
        return {};
    }

    const record = body as Record<string, unknown>;
    const requestSource =
        typeof record.source === "string" && record.source.length > 0
            ? record.source
            : undefined;
    const requestId =
        typeof record.id === "string" && record.id.length > 0
            ? record.id
            : undefined;
    const eventType =
        typeof record.type === "string" && record.type.length > 0
            ? record.type
            : undefined;

    return {
        ...(requestSource !== undefined ? { requestSource } : {}),
        ...(requestId !== undefined ? { requestId } : {}),
        ...(eventType !== undefined ? { eventType } : {}),
    };
}

export class CloudflareDlqHandler implements TerminalFailureHandler {
    constructor(
        private readonly dlq: Queue<DeadLetterMessage>,
        private readonly now: () => Date = () => new Date(),
    ) {}

    async handle(record: TerminalFailureRecord): Promise<void> {
        const identity = extractSafeIdentity(record.body);

        const message: DeadLetterMessage = {
            queueMessageId: record.queueMessageId,
            ...identity,
            attempts: record.attempts,
            code: record.code,
            reason: record.reason,
            failedAt: this.now().toISOString(),
        };

        await this.dlq.send(message);
    }
}
