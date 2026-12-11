import { z } from "zod";
import { eventSchema } from "./event";

export const failedSchema = eventSchema.extend({
    type: z.literal("email.failed"),
    data: z.object({
        requestId: z.string().min(1),
        requestSource: z.string().min(1),
        to: z.email(),
        reason: z.string().min(1),
        code: z.string().min(1),
        failedAt: z.iso.datetime({ offset: true }),
    }),
});

export type FailedEvent = z.infer<typeof failedSchema>;

export type FailedData = FailedEvent["data"];