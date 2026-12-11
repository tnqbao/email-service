import { z } from "zod";
import { eventSchema } from "./event";

export const sentSchema = eventSchema.extend({
    type: z.literal("email.sent"),
    data: z.object({
        requestId: z.string().min(1),
        requestSource: z.string().min(1),
        to: z.email(),
        provider: z.string().min(1),
        messageId: z.string().min(1),
        sentAt: z.iso.datetime({ offset: true }),
    }),
});

export type SentEvent = z.infer<typeof sentSchema>;

export type SentData = SentEvent["data"];