import Handlebars from "handlebars";

import type {
    TemplateRenderer,
    RenderedTemplate,
} from "../../../application/ports/renderer";

import type { Template } from "../../../templates/template";

import { RendererError }
    from "../../../application/errors/renderer";

export class HandlebarsRenderer implements TemplateRenderer {constructor(
        private readonly templates: ReadonlyMap<string, Template>) {}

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
                subject: this.compile(template.subject, variables, true),
                html: this.compile(template.html, variables),
                ...(template.text !== undefined
                    ? {
                        text: this.compile(
                            template.text,
                            variables,
                            true,
                        ),
                    }
                    : {}),
            };
        } catch {
            throw new RendererError("Failed to render template");
        }
    }

    private compile(
        content: string,
        variables: Record<string, unknown>,
        noEscape = false,
    ): string {
        return Handlebars.compile(content, {
            strict: true,
            noEscape,
        })(variables);
    }
}