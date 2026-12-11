import { describe, expect, it } from "vitest";

import { WorkerPool } from "@/shared/concurrency/pool";

describe("WorkerPool", () => {
    it("should reject invalid concurrency", () => {
        expect(() => new WorkerPool(0)).toThrow(RangeError);
        expect(() => new WorkerPool(-1)).toThrow(RangeError);
        expect(() => new WorkerPool(1.5)).toThrow(RangeError);
        expect(() => new WorkerPool(Infinity)).toThrow(RangeError);
        expect(() => new WorkerPool(NaN)).toThrow(RangeError);
    });

    it("should process all items", async () => {
        const pool = new WorkerPool(2);

        const results = await pool.execute<number, number>(
            [1, 2, 3],
            async (item: number): Promise<number> => item * 2,
        );

        expect(results).toEqual([
            { status: "fulfilled", value: 2 },
            { status: "fulfilled", value: 4 },
            { status: "fulfilled", value: 6 },
        ]);
    });

    it("should limit concurrent tasks", async () => {
        const pool = new WorkerPool(2);

        let active = 0;
        let peak = 0;

        await pool.execute<number, number>(
            [1, 2, 3, 4, 5],
            async (item: number): Promise<number> => {
                active++;
                peak = Math.max(peak, active);

                try {
                    await new Promise<void>(
                        resolve => setTimeout(resolve, 10),
                    );

                    return item;
                } finally {
                    active--;
                }
            },
        );

        expect(peak).toBe(2);
        expect(active).toBe(0);
    });

    it("should isolate task failures", async () => {
        const pool = new WorkerPool(2);

        const results = await pool.execute<number, number>(
            [1, 2, 3],
            async (item: number): Promise<number> => {
                if (item === 2) {
                    throw new Error("Task failed");
                }

                return item;
            },
        );

        expect(results[0]).toEqual({
            status: "fulfilled",
            value: 1,
        });

        expect(results[1]).toEqual({
            status: "rejected",
            reason: new Error("Task failed"),
        });

        expect(results[2]).toEqual({
            status: "fulfilled",
            value: 3,
        });
    });

    it("should preserve input order", async () => {
        const pool = new WorkerPool(3);

        const results = await pool.execute<number, number>(
            [30, 20, 10],
            async (item: number): Promise<number> => {
                await new Promise<void>(
                    resolve => setTimeout(resolve, item),
                );

                return item;
            },
        );

        expect(results).toEqual([
            { status: "fulfilled", value: 30 },
            { status: "fulfilled", value: 20 },
            { status: "fulfilled", value: 10 },
        ]);
    });

    it("should handle empty input", async () => {
        const pool = new WorkerPool(2);

        const results = await pool.execute<number, number>(
            [],
            async (item: number): Promise<number> => item,
        );

        expect(results).toEqual([]);
    });
});