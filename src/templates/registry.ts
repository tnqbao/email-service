import type { Template } from "./template";
import { verifyTemplate } from "./verify";

export const templates: ReadonlyMap<string, Template> =
    new Map([
        ["verify-email", verifyTemplate],
    ]);