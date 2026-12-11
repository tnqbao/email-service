import Mustache from "mustache";

import type {
    TemplateRenderer,
    RenderedTemplate,
} from "../../../application/ports/renderer";

import type {
    Template,
} from "../../../templates/template";

import {
    RendererError,
} from "../../../application/errors/renderer";

export class MustacheRenderer implements TemplateRenderer {
    constructor(
        private readonly templates: ReadonlyMap<string, Template>,
    ) {}

    async render(
        name: string,
        variables: Record<string, unknown>,
    ): Promise<RenderedTemplate> {
        const template = this.templates.get(name);

        if (!template) {
            throw new RendererError("Template not found");
        }

        try {
            return {
                subject: this.renderPlainText(
                    template.subject,
                    variables,
                ),
                html: Mustache.render(
                    template.html,
                    variables,
                ),
                ...(template.text !== undefined
                    ? {
                        text: this.renderPlainText(
                            template.text,
                            variables,
                        ),
                    }
                    : {}),
            };
        } catch {
            throw new RendererError("Failed to render template");
        }
    }

    private renderPlainText(
        content: string,
        variables: Record<string, unknown>,
    ): string {
        return Mustache.render(
            content,
            variables,
            undefined,
            {
                escape: value => String(value),
            },
        );
    }
}