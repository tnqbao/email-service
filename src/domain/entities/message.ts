import type { EmailAddress } from "../value-objects/address";

export interface EmailMessage {
    readonly id: string;
    readonly to: EmailAddress;
    readonly subject: string;
    readonly html: string;
    readonly text?: string;
}