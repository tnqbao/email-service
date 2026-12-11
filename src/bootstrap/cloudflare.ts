import type {
    D1Database,
    MessageBatch,
    Queue,
    ScheduledController,
} from "@cloudflare/workers-types";

import { CloudflareQueueConsumer } from "@/adapters/inbound/cloudflare-queue/consumer";
import {
    CloudflareDlqHandler,
    type DeadLetterMessage,
} from "@/adapters/inbound/cloudflare-queue/dlq";
import { ResendProvider } from "@/adapters/outbound/email/resend/provider";
import { CloudflareQueueEventPublisher } from "@/adapters/outbound/events/cloudflare-queue/publisher";
import { D1EventOutbox } from "@/adapters/outbound/persistence/d1/outbox";
import { D1EmailRepository } from "@/adapters/outbound/persistence/d1/repository";
import { MustacheRenderer } from "@/adapters/outbound/renderers/mustache";
import type { OutboundEvent } from "@/application/ports/event-publisher";
import { MessageProcessor } from "@/application/processors/message";
import { OutboxDispatcher } from "@/application/services/outbox-dispatcher";
import { SendUseCase } from "@/application/use-cases/send";
import { ConfigError, parseConfig } from "@/config/config";
import { WorkerPool } from "@/shared/concurrency/pool";
import { StructuredLogger } from "@/shared/logger/logger";
import {
    InMemoryMetricsRecorder,
    type MetricsRecorder,
} from "@/shared/metrics/metrics";
import { RetryPolicy } from "@/shared/retry/policy";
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
    readonly EMAIL_DB?: D1Database;
    readonly EMAIL_EVENTS_QUEUE?: Queue<OutboundEvent>;
    readonly EMAIL_DLQ?: Queue<DeadLetterMessage>;
}

export interface CloudflareRuntimeContext {
    readonly consumer: CloudflareQueueConsumer;
    readonly outboxDispatcher?: OutboxDispatcher;
    readonly metrics: MetricsRecorder;
}

export function createCloudflareRuntime(
    env: CloudflareEnv,
): CloudflareRuntimeContext {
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

    const logger = new StructuredLogger(config.public.logging);
    const metrics = new InMemoryMetricsRecorder();
    const retryPolicy = new RetryPolicy(config.public.retry);

    const provider = new ResendProvider({
        apiKey,
        from: config.public.emailFrom,
        timeoutMs: config.public.requestTimeoutMs,
    });

    const renderer = new MustacheRenderer(templates);
    const repository = env.EMAIL_DB
        ? new D1EmailRepository(env.EMAIL_DB)
        : undefined;

    const outboxDispatcher =
        env.EMAIL_DB && env.EMAIL_EVENTS_QUEUE
            ? new OutboxDispatcher(
                  new D1EventOutbox(env.EMAIL_DB),
                  new CloudflareQueueEventPublisher(env.EMAIL_EVENTS_QUEUE),
              )
            : undefined;

    const sendUseCase = new SendUseCase(provider, renderer, repository, {
        leaseDurationMs: config.public.leaseDurationMs,
        metrics,
    });

    const processor = new MessageProcessor(sendUseCase, {
        serviceSource: config.public.serviceSource,
        ...(outboxDispatcher !== undefined ? { outboxDispatcher } : {}),
    });

    const workerPool = new WorkerPool(config.public.workerConcurrency);
    const terminalFailureHandler = env.EMAIL_DLQ
        ? new CloudflareDlqHandler(env.EMAIL_DLQ)
        : undefined;

    const consumer = new CloudflareQueueConsumer(processor, workerPool, {
        retryDelayCalculator: retryPolicy,
        logger,
        metrics,
        ...(terminalFailureHandler !== undefined
            ? { terminalFailureHandler }
            : {}),
    });

    return {
        consumer,
        metrics,
        ...(outboxDispatcher !== undefined ? { outboxDispatcher } : {}),
    };
}

export default {
    async queue(
        batch: MessageBatch<unknown>,
        env: CloudflareEnv,
    ): Promise<void> {
        const runtime = createCloudflareRuntime(env);
        await runtime.consumer.consume(batch);
    },

    async scheduled(
        _controller: ScheduledController,
        env: CloudflareEnv,
    ): Promise<void> {
        const runtime = createCloudflareRuntime(env);
        if (runtime.outboxDispatcher) {
            await runtime.outboxDispatcher.flush();
        }
    },
};
