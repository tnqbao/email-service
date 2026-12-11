import type { Queue } from "@cloudflare/workers-types";

import type {
    EventPublisher,
    OutboundEvent,
} from "@/application/ports/event-publisher";
import { failedSchema } from "@/contracts/events/failed";
import { sentSchema } from "@/contracts/events/sent";

export class CloudflareQueueEventPublisher implements EventPublisher {
    constructor(private readonly queue: Queue<OutboundEvent>) {}

    async publish(event: OutboundEvent): Promise<void> {
        const validated =
            event.type === "email.sent"
                ? sentSchema.parse(event)
                : failedSchema.parse(event);

        await this.queue.send(validated);
    }
}
