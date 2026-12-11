import {
    failedSchema,
    type FailedEvent,
} from "@/contracts/events/failed";
import { sentSchema, type SentEvent } from "@/contracts/events/sent";
import { hashPayload } from "@/shared/hash/payload";

const CLOUDEVENTS_SPEC_VERSION = "1.0" as const;
const JSON_CONTENT_TYPE = "application/json" as const;
const EVENT_ID_HASH_LENGTH = 32;

export interface CreateSentEventInput {
    readonly serviceSource: string;
    readonly requestId: string;
    readonly requestSource: string;
    readonly to: string;
    readonly provider: string;
    readonly messageId: string;
    readonly now?: Date;
}

export interface CreateFailedEventInput {
    readonly serviceSource: string;
    readonly requestId: string;
    readonly requestSource: string;
    readonly to: string;
    readonly code: string;
    readonly reason: string;
    readonly now?: Date;
}

export async function createStableEventId(
    eventType: "email.sent" | "email.failed",
    requestSource: string,
    requestId: string,
): Promise<string> {
    const hash = await hashPayload({
        eventType,
        requestSource,
        requestId,
    });

    return `${eventType}:${hash.slice(0, EVENT_ID_HASH_LENGTH)}`;
}

export async function createSentEvent(
    input: CreateSentEventInput,
): Promise<SentEvent> {
    const timestamp = (input.now ?? new Date()).toISOString();
    const id = await createStableEventId(
        "email.sent",
        input.requestSource,
        input.requestId,
    );

    return sentSchema.parse({
        specversion: CLOUDEVENTS_SPEC_VERSION,
        id,
        source: input.serviceSource,
        type: "email.sent",
        time: timestamp,
        datacontenttype: JSON_CONTENT_TYPE,
        data: {
            requestId: input.requestId,
            requestSource: input.requestSource,
            to: input.to,
            provider: input.provider,
            messageId: input.messageId,
            sentAt: timestamp,
        },
    });
}

export async function createFailedEvent(
    input: CreateFailedEventInput,
): Promise<FailedEvent> {
    const timestamp = (input.now ?? new Date()).toISOString();
    const id = await createStableEventId(
        "email.failed",
        input.requestSource,
        input.requestId,
    );

    return failedSchema.parse({
        specversion: CLOUDEVENTS_SPEC_VERSION,
        id,
        source: input.serviceSource,
        type: "email.failed",
        time: timestamp,
        datacontenttype: JSON_CONTENT_TYPE,
        data: {
            requestId: input.requestId,
            requestSource: input.requestSource,
            to: input.to,
            code: input.code,
            reason: input.reason,
            failedAt: timestamp,
        },
    });
}
