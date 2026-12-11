import type { EmailMessage } from "../../domain/entities/message";

export interface SendResult {
    readonly messageId: string;
    readonly provider: string;
}

export interface EmailProvider {
    send(message: EmailMessage): Promise<SendResult>;
}