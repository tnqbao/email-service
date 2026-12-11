export class WorkerPool {
    constructor(
        private readonly concurrency: number,
    ) {
        if (
            !Number.isSafeInteger(concurrency) ||
            concurrency < 1
        ) {
            throw new RangeError(
                "Concurrency must be a positive integer",
            );
        }
    }

    async execute<T, R>(
        items: readonly T[],
        handler: (item: T) => Promise<R>,
    ): Promise<PromiseSettledResult<R>[]> {
        const results: PromiseSettledResult<R>[] =
            new Array(items.length);

        let cursor = 0;

        const worker = async (): Promise<void> => {
            while (cursor < items.length) {
                const index = cursor++;
                const item = items[index] as T;

                try {
                    const value = await handler(item);

                    results[index] = {
                        status: "fulfilled",
                        value,
                    };
                } catch (reason) {
                    results[index] = {
                        status: "rejected",
                        reason,
                    };
                }
            }
        };

        const workerCount = Math.min(
            this.concurrency,
            items.length,
        );

        await Promise.all(
            Array.from(
                { length: workerCount },
                () => worker(),
            ),
        );

        return results;
    }
}