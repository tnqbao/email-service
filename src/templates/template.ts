import type { z } from "zod";

export interface Template {
    readonly subject: string;
    readonly html: string;
    readonly text?: string;
    readonly variablesSchema: z.ZodType<Record<string, unknown>>;
}
