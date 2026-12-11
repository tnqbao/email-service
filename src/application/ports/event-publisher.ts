import type { FailedEvent } from "@/contracts/events/failed";
import type { SentEvent } from "@/contracts/events/sent";

export type OutboundEvent = SentEvent | FailedEvent;

export interface EventPublisher {
    publish(event: OutboundEvent): Promise<void>;
}
