import type { Queue } from "@cloudflare/workers-types";
import { describe, expect, it, vi } from "vitest";

import { CloudflareQueueEventPublisher } from "@/adapters/outbound/events/cloudflare-queue/publisher";
import {
    createFailedEvent,
    createSentEvent,
} from "@/application/events/factory";
import type { OutboundEvent } from "@/application/ports/event-publisher";

describe("CloudflareQueueEventPublisher", () => {
    it("should validate and send email.sent event to Cloudflare Queue", async () => {
        const send = vi.fn().mockResolvedValue(undefined);
        const publisher = new CloudflareQueueEventPublisher({
            send,
        } as unknown as Queue<OutboundEvent>);

        const event = await createSentEvent({
            serviceSource: "email-service",
            requestId: "req-1",
            requestSource: "auth-service",
            to: "user@example.com",
            provider: "resend",
            messageId: "msg-1",
        });

        await publisher.publish(event);

        expect(send).toHaveBeenCalledTimes(1);
        expect(send).toHaveBeenCalledWith(event);
    });

    it("should validate and send email.failed event to Cloudflare Queue", async () => {
        const send = vi.fn().mockResolvedValue(undefined);
        const publisher = new CloudflareQueueEventPublisher({
            send,
        } as unknown as Queue<OutboundEvent>);

        const event = await createFailedEvent({
            serviceSource: "email-service",
            requestId: "req-2",
            requestSource: "auth-service",
            to: "user@example.com",
            code: "DOMAIN_ERROR",
            reason: "Invalid email message",
        });

        await publisher.publish(event);

        expect(send).toHaveBeenCalledTimes(1);
        expect(send).toHaveBeenCalledWith(event);
    });
});
