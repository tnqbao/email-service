import type {
    EventPublisher,
    OutboundEvent,
} from "../ports/event-publisher";
import type { EventOutbox } from "../ports/outbox";

const DEFAULT_FLUSH_LIMIT = 50;
const PUBLISH_FAILURE_REASON = "Event publication failed";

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
        return this.tryPublish(event.id, event);
    }

    async flush(limit = DEFAULT_FLUSH_LIMIT): Promise<OutboxFlushSummary> {
        const pending = await this.outbox.fetchPending(limit);
        let published = 0;
        let failed = 0;

        for (const entry of pending) {
            const ok = await this.tryPublish(entry.eventId, entry.event);
            if (ok) {
                published++;
            } else {
                failed++;
            }
        }

        return {
            fetched: pending.length,
            published,
            failed,
        };
    }

    private async tryPublish(
        eventId: string,
        event: OutboundEvent,
    ): Promise<boolean> {
        try {
            await this.publisher.publish(event);
            await this.outbox.markPublished(eventId, this.now());
            return true;
        } catch {
            await this.outbox.markPublishFailed(
                eventId,
                PUBLISH_FAILURE_REASON,
                this.now(),
            );
            return false;
        }
    }
}
