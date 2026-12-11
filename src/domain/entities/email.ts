import type { EmailAddress } from "../value-objects/email-address";

export interface Email {
    readonly id: string;
    readonly to: EmailAddress;
    readonly subject: string;
    readonly html: string;
    readonly text?: string;
}