export interface RenderedTemplate {
    readonly subject: string;
    readonly html: string;
    readonly text?: string;
}

export interface TemplateRenderer {
    render(
        template: string,
        variables: Record<string, unknown>
    ): Promise<RenderedTemplate>;
}