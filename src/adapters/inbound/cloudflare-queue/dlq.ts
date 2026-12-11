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

function readNonEmptyString(
    record: Record<string, unknown>,
    key: string,
): string | undefined {
    const value = record[key];
    if (typeof value !== "string" || value.length === 0) {
        return undefined;
    }

    return value;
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
    const requestSource = readNonEmptyString(record, "source");
    const requestId = readNonEmptyString(record, "id");
    const eventType = readNonEmptyString(record, "type");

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
