function canonicalize(value: unknown): unknown {
    if (value === null || typeof value !== "object") {
        return value;
    }

    if (Array.isArray(value)) {
        return value.map(item => canonicalize(item));
    }

    const entries = Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

    const sorted: Record<string, unknown> = {};
    for (const [key, val] of entries) {
        sorted[key] = canonicalize(val);
    }

    return sorted;
}

export async function hashPayload(payload: unknown): Promise<string> {
    const serialized = JSON.stringify(canonicalize(payload));
    const bytes = new TextEncoder().encode(serialized);
    const digest = await crypto.subtle.digest("SHA-256", bytes);

    return Array.from(new Uint8Array(digest))
        .map(byte => byte.toString(16).padStart(2, "0"))
        .join("");
}
