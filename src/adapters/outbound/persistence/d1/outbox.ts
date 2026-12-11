import type { D1Database } from "@cloudflare/workers-types";

import type { OutboundEvent } from "@/application/ports/event-publisher";
import type { EventOutbox, OutboxEntry } from "@/application/ports/outbox";
import { failedSchema } from "@/contracts/events/failed";
import { sentSchema } from "@/contracts/events/sent";

interface OutboxRow {
    readonly event_id: string;
    readonly event_type: "email.sent" | "email.failed";
    readonly payload: string;
    readonly attempts: number;
    readonly created_at: number;
}

export class D1EventOutbox implements EventOutbox {
    constructor(private readonly db: D1Database) {}

    async enqueue(event: OutboundEvent, nowMs: number): Promise<void> {
        await this.db
            .prepare(
                `INSERT OR IGNORE INTO event_outbox (
                    event_id,
                    event_type,
                    payload,
                    status,
                    attempts,
                    created_at,
                    updated_at
                ) VALUES (?, ?, ?, 'pending', 0, ?, ?)`,
            )
            .bind(
                event.id,
                event.type,
                JSON.stringify(event),
                nowMs,
                nowMs,
            )
            .run();
    }

    async fetchPending(limit: number): Promise<readonly OutboxEntry[]> {
        const result = await this.db
            .prepare(
                `SELECT
                    event_id,
                    event_type,
                    payload,
                    attempts,
                    created_at
                FROM event_outbox
                WHERE status = 'pending'
                ORDER BY created_at ASC
                LIMIT ?`,
            )
            .bind(limit)
            .all<OutboxRow>();

        return result.results.map(row => {
            const raw: unknown = JSON.parse(row.payload);
            const event: OutboundEvent =
                row.event_type === "email.sent"
                    ? sentSchema.parse(raw)
                    : failedSchema.parse(raw);

            return {
                eventId: row.event_id,
                eventType: row.event_type,
                event,
                attempts: row.attempts,
                createdAt: row.created_at,
            };
        });
    }

    async markPublished(eventId: string, nowMs: number): Promise<void> {
        await this.db
            .prepare(
                `UPDATE event_outbox
                SET status = 'published',
                    published_at = ?,
                    last_error = NULL,
                    updated_at = ?
                WHERE event_id = ?`,
            )
            .bind(nowMs, nowMs, eventId)
            .run();
    }

    async markPublishFailed(
        eventId: string,
        error: string,
        nowMs: number,
    ): Promise<void> {
        await this.db
            .prepare(
                `UPDATE event_outbox
                SET attempts = attempts + 1,
                    last_error = ?,
                    updated_at = ?
                WHERE event_id = ? AND status = 'pending'`,
            )
            .bind(error, nowMs, eventId)
            .run();
    }
}
