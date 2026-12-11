import type { SendCommand } from "../commands/send";
import type { EmailProvider, SendResult } from "../ports/provider";
import type { TemplateRenderer } from "../ports/renderer";
import type { EmailMessage } from "../../domain/entities/message";
import { EmailAddress } from "../../domain/value-objects/address";

export class SendUseCase {
    constructor(
        private readonly provider: EmailProvider,
        private readonly renderer: TemplateRenderer,
    ) {}

    async execute(command: SendCommand): Promise<SendResult> {
        const to = EmailAddress.create(command.to);

        const rendered = await this.renderer.render(
            command.template,
            command.variables,
        );

        const message: EmailMessage = {
            id: JSON.stringify([
                command.requestSource,
                command.requestId,
            ]),
            to,
            subject: rendered.subject,
            html: rendered.html,
            ...(rendered.text !== undefined
                ? { text: rendered.text }
                : {}),
        };

        return this.provider.send(message);
    }
}