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

const UNESCAPED_MUSTACHE_REGEX = /\{\{\{|\{\{&/;
const SUBJECT_HEADER_INJECTION_REGEX = /[\r\n]/;

export class MustacheRenderer implements TemplateRenderer {
    constructor(
        private readonly templates: ReadonlyMap<string, Template>,
    ) {}

    async render(
        name: string,
        variables: Record<string, unknown>,
    ): Promise<RenderedTemplate> {
        const normalizedName = name.trim();
        if (normalizedName.length === 0) {
            throw new RendererError("Invalid template name");
        }

        const template = this.templates.get(normalizedName);

        if (!template) {
            throw new RendererError("Template not found");
        }

        if (UNESCAPED_MUSTACHE_REGEX.test(template.html)) {
            throw new RendererError(
                "Unsafe unescaped HTML interpolation is not allowed",
            );
        }

        const parsedVariables = template.variablesSchema.safeParse(variables);
        if (!parsedVariables.success) {
            throw new RendererError("Invalid template variables");
        }

        const validatedVariables = parsedVariables.data;

        let subject: string;
        let html: string;
        let text: string | undefined;

        try {
            subject = this.renderPlainText(
                template.subject,
                validatedVariables,
            );
            html = Mustache.render(
                template.html,
                validatedVariables,
            );
            text =
                template.text !== undefined
                    ? this.renderPlainText(
                          template.text,
                          validatedVariables,
                      )
                    : undefined;
        } catch {
            throw new RendererError("Failed to render template");
        }

        if (SUBJECT_HEADER_INJECTION_REGEX.test(subject)) {
            throw new RendererError(
                "Rendered email subject contains invalid line breaks",
            );
        }

        return {
            subject,
            html,
            ...(text !== undefined ? { text } : {}),
        };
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
