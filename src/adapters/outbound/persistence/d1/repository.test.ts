import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { fileURLToPath } from "node:url";

import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import { describe, expect, it } from "vitest";

import { D1EmailRepository } from "@/adapters/outbound/persistence/d1/repository";

export function createSqliteD1Adapter(sqlMigrations: readonly string[]): D1Database {
    const db = new DatabaseSync(":memory:");

    for (const sql of sqlMigrations) {
        db.exec(sql);
    }

    const createStatement = (
        query: string,
        params: SQLInputValue[] = [],
    ): D1PreparedStatement => {
        const stmt = {
            bind(...values: unknown[]): D1PreparedStatement {
                return createStatement(query, values as SQLInputValue[]);
            },
            async first<T = Record<string, unknown>>(
                colName?: string,
            ): Promise<T | null> {
                const prepared = db.prepare(query);
                const row = prepared.get(...params) as
                    | Record<string, unknown>
                    | undefined;
                if (!row) {
                    return null;
                }
                if (colName !== undefined) {
                    return (row[colName] ?? null) as T | null;
                }
                return row as T;
            },
            async run() {
                const prepared = db.prepare(query);
                const res = prepared.run(...params);
                return {
                    success: true,
                    results: [],
                    meta: {
                        duration: 0,
                        size_after: 0,
                        rows_read: 0,
                        rows_written: Number(res.changes),
                        last_row_id: Number(res.lastInsertRowid),
                        changed_db: Number(res.changes) > 0,
                        changes: Number(res.changes),
                    },
                };
            },
            async all<T = Record<string, unknown>>() {
                const prepared = db.prepare(query);
                const rows = prepared.all(...params) as T[];
                return {
                    success: true,
                    results: rows,
                    meta: {
                        duration: 0,
                        size_after: 0,
                        rows_read: rows.length,
                        rows_written: 0,
                        last_row_id: 0,
                        changed_db: false,
                        changes: 0,
                    },
                };
            },
            async raw() {
                return [];
            },
        };

        return stmt as unknown as D1PreparedStatement;
    };

    const adapter = {
        prepare(query: string): D1PreparedStatement {
            return createStatement(query);
        },
        async batch(statements: D1PreparedStatement[]) {
            const results = [];
            for (const s of statements) {
                results.push(await s.run());
            }
            return results;
        },
        async exec(query: string) {
            db.exec(query);
            return { count: 1, duration: 0 };
        },
        async dump() {
            return new ArrayBuffer(0);
        },
        withSession() {
            return adapter;
        },
    };

    return adapter as unknown as D1Database;
}

const migration0001 = readFileSync(
    fileURLToPath(new URL("./migrations/0001_init.sql", import.meta.url)),
    "utf8",
);

describe("D1EmailRepository", () => {
    it("should claim a new request and mark it sent", async () => {
        const repo = new D1EmailRepository(
            createSqliteD1Adapter([migration0001]),
        );

        const claim = await repo.claim({
            requestSource: "auth-service",
            requestId: "req-1",
            payloadHash: "hash-a",
            ownerId: "owner-1",
            nowMs: 1_000,
            leaseDurationMs: 60_000,
        });

        expect(claim).toEqual({
            status: "claimed",
            ownerId: "owner-1",
            attemptCount: 1,
        });

        const updated = await repo.markSent({
            requestSource: "auth-service",
            requestId: "req-1",
            ownerId: "owner-1",
            provider: "resend",
            messageId: "msg-123",
            nowMs: 2_000,
        });

        expect(updated).toBe("updated");

        const duplicate = await repo.claim({
            requestSource: "auth-service",
            requestId: "req-1",
            payloadHash: "hash-a",
            ownerId: "owner-2",
            nowMs: 3_000,
            leaseDurationMs: 60_000,
        });

        expect(duplicate).toEqual({
            status: "already_sent",
            provider: "resend",
            messageId: "msg-123",
        });
    });

    it("should reject concurrent claims while lease is active", async () => {
        const repo = new D1EmailRepository(
            createSqliteD1Adapter([migration0001]),
        );

        const first = await repo.claim({
            requestSource: "auth-service",
            requestId: "req-2",
            payloadHash: "hash-a",
            ownerId: "owner-1",
            nowMs: 1_000,
            leaseDurationMs: 60_000,
        });
        expect(first.status).toBe("claimed");

        const second = await repo.claim({
            requestSource: "auth-service",
            requestId: "req-2",
            payloadHash: "hash-a",
            ownerId: "owner-2",
            nowMs: 10_000,
            leaseDurationMs: 60_000,
        });

        expect(second).toEqual({
            status: "in_progress",
            leaseExpiresAt: 61_000,
        });
    });

    it("should recover expired leases and reject stale owners", async () => {
        const repo = new D1EmailRepository(
            createSqliteD1Adapter([migration0001]),
        );

        await repo.claim({
            requestSource: "auth-service",
            requestId: "req-3",
            payloadHash: "hash-a",
            ownerId: "owner-1",
            nowMs: 1_000,
            leaseDurationMs: 10_000,
        });

        const recovered = await repo.claim({
            requestSource: "auth-service",
            requestId: "req-3",
            payloadHash: "hash-a",
            ownerId: "owner-2",
            nowMs: 11_000,
            leaseDurationMs: 10_000,
        });

        expect(recovered).toEqual({
            status: "claimed",
            ownerId: "owner-2",
            attemptCount: 2,
        });

        const staleUpdate = await repo.markSent({
            requestSource: "auth-service",
            requestId: "req-3",
            ownerId: "owner-1",
            provider: "resend",
            messageId: "stale-msg",
            nowMs: 12_000,
        });

        expect(staleUpdate).toBe("stale_owner");

        const validUpdate = await repo.markSent({
            requestSource: "auth-service",
            requestId: "req-3",
            ownerId: "owner-2",
            provider: "resend",
            messageId: "valid-msg",
            nowMs: 12_500,
        });

        expect(validUpdate).toBe("updated");
    });

    it("should allow retry after retryable_failed and prevent retry after permanent failed", async () => {
        const repo = new D1EmailRepository(
            createSqliteD1Adapter([migration0001]),
        );

        await repo.claim({
            requestSource: "auth-service",
            requestId: "req-4",
            payloadHash: "hash-a",
            ownerId: "owner-1",
            nowMs: 1_000,
            leaseDurationMs: 60_000,
        });

        const tempFail = await repo.markRetryableFailed({
            requestSource: "auth-service",
            requestId: "req-4",
            ownerId: "owner-1",
            errorCode: "PROVIDER_ERROR",
            errorReason: "Temporary 503",
            nowMs: 2_000,
        });
        expect(tempFail).toBe("updated");

        const retryClaim = await repo.claim({
            requestSource: "auth-service",
            requestId: "req-4",
            payloadHash: "hash-a",
            ownerId: "owner-2",
            nowMs: 3_000,
            leaseDurationMs: 60_000,
        });
        expect(retryClaim).toEqual({
            status: "claimed",
            ownerId: "owner-2",
            attemptCount: 2,
        });

        const permFail = await repo.markFailed({
            requestSource: "auth-service",
            requestId: "req-4",
            ownerId: "owner-2",
            errorCode: "DOMAIN_ERROR",
            errorReason: "Invalid email message",
            nowMs: 4_000,
        });
        expect(permFail).toBe("updated");

        const afterPermFail = await repo.claim({
            requestSource: "auth-service",
            requestId: "req-4",
            payloadHash: "hash-a",
            ownerId: "owner-3",
            nowMs: 5_000,
            leaseDurationMs: 60_000,
        });
        expect(afterPermFail).toEqual({
            status: "already_failed",
            errorCode: "DOMAIN_ERROR",
            errorReason: "Invalid email message",
        });
    });

    it("should detect payload conflict for identical request identity", async () => {
        const repo = new D1EmailRepository(
            createSqliteD1Adapter([migration0001]),
        );

        await repo.claim({
            requestSource: "auth-service",
            requestId: "req-5",
            payloadHash: "hash-original",
            ownerId: "owner-1",
            nowMs: 1_000,
            leaseDurationMs: 60_000,
        });

        const conflict = await repo.claim({
            requestSource: "auth-service",
            requestId: "req-5",
            payloadHash: "hash-different",
            ownerId: "owner-2",
            nowMs: 2_000,
            leaseDurationMs: 60_000,
        });

        expect(conflict).toEqual({ status: "payload_conflict" });
    });
});
