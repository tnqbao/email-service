import type { EmailMessage } from "../../domain/entities/message";

export interface EmailRepository {
    save(message: EmailMessage): Promise<void>;
}
