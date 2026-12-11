import type { MessageBatch } from "@cloudflare/workers-types";

import { CloudflareQueueConsumer } from "@/adapters/inbound/cloudflare-queue/consumer";
import { ResendProvider } from "@/adapters/outbound/email/resend/provider";
import { MustacheRenderer } from "@/adapters/outbound/renderers/mustache";
import { MessageProcessor } from "@/application/processors/message";
import { SendUseCase } from "@/application/use-cases/send";
import { ConfigError, parseConfig } from "@/config/config";
import { WorkerPool } from "@/shared/concurrency/pool";
import { templates } from "@/templates/registry";

export interface CloudflareEnv {
    readonly EMAIL_PROVIDER?: string;
    readonly EMAIL_FROM?: string;
    readonly RESEND_API_KEY?: string;
    readonly REQUEST_TIMEOUT_MS?: string;
    readonly WORKER_CONCURRENCY?: string;
    readonly RETRY_MAX_ATTEMPTS?: string;
    readonly RETRY_BASE_DELAY_MS?: string;
    readonly RETRY_MAX_DELAY_MS?: string;
    readonly RETRY_JITTER?: string;
    readonly LOG_LEVEL?: string;
    readonly LOG_ENABLED?: string;
    readonly LEASE_DURATION_MS?: string;
    readonly SERVICE_SOURCE?: string;
}

export function createCloudflareConsumer(
    env: CloudflareEnv,
): CloudflareQueueConsumer {
    const config = parseConfig(env as Record<string, unknown>);

    if (config.public.emailProvider !== "resend") {
        throw new ConfigError(
            `Unsupported email provider for Cloudflare runtime: ${config.public.emailProvider}`,
        );
    }

    const apiKey = config.secrets.resendApiKey;
    if (!apiKey) {
        throw new ConfigError("RESEND_API_KEY is required");
    }

    const provider = new ResendProvider({
        apiKey,
        from: config.public.emailFrom,
        timeoutMs: config.public.requestTimeoutMs,
    });

    const renderer = new MustacheRenderer(templates);
    const sendUseCase = new SendUseCase(provider, renderer);
    const processor = new MessageProcessor(sendUseCase);
    const workerPool = new WorkerPool(config.public.workerConcurrency);

    return new CloudflareQueueConsumer(processor, workerPool, {
        defaultRetryDelaySeconds: Math.ceil(
            config.public.retry.baseDelayMs / 1000,
        ),
    });
}

export default {
    async queue(
        batch: MessageBatch<unknown>,
        env: CloudflareEnv,
    ): Promise<void> {
        const consumer = createCloudflareConsumer(env);
        await consumer.consume(batch);
    },
};
