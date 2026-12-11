import type { OutboundEvent } from "./event-publisher";

export interface OutboxEntry {
    readonly eventId: string;
    readonly eventType: OutboundEvent["type"];
    readonly event: OutboundEvent;
    readonly attempts: number;
    readonly createdAt: number;
}

export interface EventOutbox {
    enqueue(event: OutboundEvent, nowMs: number): Promise<void>;
    fetchPending(limit: number): Promise<readonly OutboxEntry[]>;
    markPublished(eventId: string, nowMs: number): Promise<void>;
    markPublishFailed(
        eventId: string,
        error: string,
        nowMs: number,
    ): Promise<void>;
}
