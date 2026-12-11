import type {
    EventPublisher,
    OutboundEvent,
} from "../ports/event-publisher";
import type { EventOutbox } from "../ports/outbox";

export interface OutboxFlushSummary {
    readonly fetched: number;
    readonly published: number;
    readonly failed: number;
}

export class OutboxDispatcher {
    constructor(
        private readonly outbox: EventOutbox,
        private readonly publisher: EventPublisher,
        private readonly now: () => number = () => Date.now(),
    ) {}

    async enqueueAndPublish(event: OutboundEvent): Promise<boolean> {
        await this.outbox.enqueue(event, this.now());

        try {
            await this.publisher.publish(event);
            await this.outbox.markPublished(event.id, this.now());
            return true;
        } catch {
            await this.outbox.markPublishFailed(
                event.id,
                "Event publication failed",
                this.now(),
            );
            return false;
        }
    }

    async flush(limit = 50): Promise<OutboxFlushSummary> {
        const pending = await this.outbox.fetchPending(limit);
        let published = 0;
        let failed = 0;

        for (const entry of pending) {
            try {
                await this.publisher.publish(entry.event);
                await this.outbox.markPublished(entry.eventId, this.now());
                published++;
            } catch {
                await this.outbox.markPublishFailed(
                    entry.eventId,
                    "Event publication failed",
                    this.now(),
                );
                failed++;
            }
        }

        return {
            fetched: pending.length,
            published,
            failed,
        };
    }
}
