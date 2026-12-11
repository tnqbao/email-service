import { z } from "zod";
import { eventSchema } from "./event";

export const sendRequestedSchema = eventSchema.extend({
    type: z.literal("email.send.requested"),
    data: z.object({
        to: z.email(),
        template: z.string().min(1),
        variables: z.record(z.string(), z.unknown()),
    }),
});

export type SendRequestedEvent = z.infer<typeof sendRequestedSchema>;

export type SendRequestedData = SendRequestedEvent["data"];