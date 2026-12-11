import { describe, expect, it } from "vitest";
import { z } from "zod";

import { MustacheRenderer } from "@/adapters/outbound/renderers/mustache";
import { RendererError } from "@/application/errors/renderer";
import { templates } from "@/templates/registry";
import type { Template } from "@/templates/template";

describe("MustacheRenderer", () => {
    it("should render valid template with HTML escaping and plain text unescaped", async () => {
        const renderer = new MustacheRenderer(templates);

        const rendered = await renderer.render("verify-email", {
            name: "<script>alert(1)</script> & Co",
            otp: "123456",
        });

        expect(rendered.subject).toBe("Verify your account");
        expect(rendered.html).toContain(
            "&lt;script&gt;alert(1)&lt;&#x2F;script&gt; &amp; Co",
        );
        expect(rendered.html).toContain("123456");
        expect(rendered.text).toContain("<script>alert(1)</script> & Co");
    });

    it("should reject unknown or blank template names", async () => {
        const renderer = new MustacheRenderer(templates);

        await expect(
            renderer.render("non-existent", { name: "Alice", otp: "123" }),
        ).rejects.toThrow(RendererError);

        await expect(
            renderer.render("   ", { name: "Alice", otp: "123" }),
        ).rejects.toThrow(RendererError);
    });

    it("should reject missing required variables and invalid variable types", async () => {
        const renderer = new MustacheRenderer(templates);

        await expect(
            renderer.render("verify-email", { name: "Alice" }),
        ).rejects.toThrow(RendererError);

        await expect(
            renderer.render("verify-email", { name: "Alice", otp: 123456 }),
        ).rejects.toThrow(RendererError);
    });

    it("should reject unsafe unescaped HTML interpolation in template definition", async () => {
        const unsafeTemplates = new Map<string, Template>([
            [
                "unsafe",
                {
                    subject: "Hello",
                    html: "<p>{{{body}}}</p>",
                    variablesSchema: z.object({ body: z.string() }),
                },
            ],
        ]);

        const renderer = new MustacheRenderer(unsafeTemplates);

        await expect(
            renderer.render("unsafe", { body: "<b>hi</b>" }),
        ).rejects.toThrow(RendererError);
    });

    it("should reject email subject containing CR/LF line breaks", async () => {
        const subjectTemplates = new Map<string, Template>([
            [
                "custom-subject",
                {
                    subject: "Hello {{name}}",
                    html: "<p>Hi {{name}}</p>",
                    variablesSchema: z.object({ name: z.string() }),
                },
            ],
        ]);

        const renderer = new MustacheRenderer(subjectTemplates);

        await expect(
            renderer.render("custom-subject", {
                name: "Alice\r\nBcc: attacker@evil.com",
            }),
        ).rejects.toThrow(RendererError);
    });
});
