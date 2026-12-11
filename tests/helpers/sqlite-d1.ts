import { DatabaseSync, type SQLInputValue } from "node:sqlite";

import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";

export function createSqliteD1Adapter(
    sqlMigrations: readonly string[],
): D1Database {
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
