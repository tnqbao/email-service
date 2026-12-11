import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const SRC_ROOT = fileURLToPath(new URL("../../src", import.meta.url));

function collectSourceFiles(dir: string): string[] {
    const entries = readdirSync(dir, { withFileTypes: true });
    const files: string[] = [];

    for (const entry of entries) {
        const fullPath = join(dir, entry.name);
        if (entry.isDirectory()) {
            files.push(...collectSourceFiles(fullPath));
        } else if (
            entry.isFile() &&
            entry.name.endsWith(".ts") &&
            !entry.name.endsWith(".test.ts")
        ) {
            files.push(fullPath);
        }
    }

    return files;
}

describe("Portability & Hexagonal Boundary Verification", () => {
    it("should keep domain layer free of infrastructure, adapter, and runtime dependencies", () => {
        const domainFiles = collectSourceFiles(join(SRC_ROOT, "domain"));
        expect(domainFiles.length).toBeGreaterThan(0);

        for (const file of domainFiles) {
            const content = readFileSync(file, "utf8");
            expect(content).not.toMatch(/@cloudflare\/workers-types/);
            expect(content).not.toMatch(/adapters\//);
            expect(content).not.toMatch(/application\//);
            expect(content).not.toMatch(/bootstrap\//);
            expect(content).not.toMatch(/process\.env/);
            expect(content).not.toMatch(/from\s+["']node:/);
        }
    });

    it("should keep application layer free of Cloudflare, adapter, and process.env dependencies", () => {
        const appFiles = collectSourceFiles(join(SRC_ROOT, "application"));
        expect(appFiles.length).toBeGreaterThan(0);

        for (const file of appFiles) {
            const content = readFileSync(file, "utf8");
            expect(content).not.toMatch(/@cloudflare\/workers-types/);
            expect(content).not.toMatch(/adapters\//);
            expect(content).not.toMatch(/bootstrap\//);
            expect(content).not.toMatch(/process\.env/);
            expect(content).not.toMatch(/from\s+["']node:/);
        }
    });

    it("should keep shared and templates layers free of Cloudflare and process.env dependencies", () => {
        const files = [
            ...collectSourceFiles(join(SRC_ROOT, "shared")),
            ...collectSourceFiles(join(SRC_ROOT, "templates")),
        ];

        for (const file of files) {
            const content = readFileSync(file, "utf8");
            expect(content).not.toMatch(/@cloudflare\/workers-types/);
            expect(content).not.toMatch(/adapters\//);
            expect(content).not.toMatch(/process\.env/);
            expect(content).not.toMatch(/from\s+["']node:/);
        }
    });
});
