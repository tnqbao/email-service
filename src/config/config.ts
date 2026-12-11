import { z } from "zod";

const STRICT_INT_REGEX = /^-?\d+$/;

function parseStrictInt(fieldName: string, min: number, max?: number) {
    return z
        .union([z.number(), z.string()])
        .transform((val, ctx): number => {
            if (typeof val === "number") {
                if (!Number.isSafeInteger(val)) {
                    ctx.addIssue({
                        code: "custom",
                        message: `${fieldName} must be a safe integer`,
                    });
                    return z.NEVER;
                }
                return val;
            }

            const trimmed = val.trim();
            if (!STRICT_INT_REGEX.test(trimmed)) {
                ctx.addIssue({
                    code: "custom",
                    message: `${fieldName} must be a valid integer string`,
                });
                return z.NEVER;
            }

            const parsed = Number(trimmed);
            if (!Number.isSafeInteger(parsed)) {
                ctx.addIssue({
                    code: "custom",
                    message: `${fieldName} must be a safe integer`,
                });
                return z.NEVER;
            }

            return parsed;
        })
        .refine(n => n >= min, {
            message: `${fieldName} must be at least ${min}`,
        })
        .refine(n => (max === undefined ? true : n <= max), {
            message: `${fieldName} must be at most ${max}`,
        });
}

function parseStrictBoolean(fieldName: string) {
    return z
        .union([z.boolean(), z.string()])
        .transform((val, ctx): boolean => {
            if (typeof val === "boolean") {
                return val;
            }

            const normalized = val.trim().toLowerCase();
            if (normalized === "true" || normalized === "1") {
                return true;
            }
            if (normalized === "false" || normalized === "0") {
                return false;
            }

            ctx.addIssue({
                code: "custom",
                message: `${fieldName} must be a valid boolean ("true", "false", "1", "0")`,
            });
            return z.NEVER;
        });
}

const rawEnvSchema = z
    .object({
        EMAIL_PROVIDER: z
            .enum(["resend", "ses", "smtp"])
            .default("resend"),
        EMAIL_FROM: z.string().trim().min(1),
        RESEND_API_KEY: z.string().trim().min(1).optional(),
        REQUEST_TIMEOUT_MS: parseStrictInt(
            "REQUEST_TIMEOUT_MS",
            100,
            120_000,
        ).default(10_000),
        WORKER_CONCURRENCY: parseStrictInt(
            "WORKER_CONCURRENCY",
            1,
            100,
        ).default(5),
        RETRY_MAX_ATTEMPTS: parseStrictInt(
            "RETRY_MAX_ATTEMPTS",
            1,
            20,
        ).default(5),
        RETRY_BASE_DELAY_MS: parseStrictInt(
            "RETRY_BASE_DELAY_MS",
            100,
            3_600_000,
        ).default(5_000),
        RETRY_MAX_DELAY_MS: parseStrictInt(
            "RETRY_MAX_DELAY_MS",
            1_000,
            43_200_000,
        ).default(300_000),
        RETRY_JITTER: parseStrictBoolean("RETRY_JITTER").default(true),
        LOG_LEVEL: z
            .enum(["debug", "info", "warn", "error"])
            .default("info"),
        LOG_ENABLED: parseStrictBoolean("LOG_ENABLED").default(true),
        LEASE_DURATION_MS: parseStrictInt(
            "LEASE_DURATION_MS",
            5_000,
            3_600_000,
        ).default(60_000),
        SERVICE_SOURCE: z
            .string()
            .trim()
            .min(1)
            .default("email-service"),
    })
    .superRefine((data, ctx) => {
        if (
            data.EMAIL_PROVIDER === "resend" &&
            (!data.RESEND_API_KEY || data.RESEND_API_KEY.length === 0)
        ) {
            ctx.addIssue({
                code: "custom",
                path: ["RESEND_API_KEY"],
                message:
                    "RESEND_API_KEY is required when EMAIL_PROVIDER is 'resend'",
            });
        }

        if (data.RETRY_MAX_DELAY_MS < data.RETRY_BASE_DELAY_MS) {
            ctx.addIssue({
                code: "custom",
                path: ["RETRY_MAX_DELAY_MS"],
                message:
                    "RETRY_MAX_DELAY_MS must be greater than or equal to RETRY_BASE_DELAY_MS",
            });
        }
    });

export type EmailProviderType = "resend" | "ses" | "smtp";
export type LogLevel = "debug" | "info" | "warn" | "error";

export interface PublicRuntimeConfig {
    readonly emailProvider: EmailProviderType;
    readonly emailFrom: string;
    readonly requestTimeoutMs: number;
    readonly workerConcurrency: number;
    readonly leaseDurationMs: number;
    readonly serviceSource: string;
    readonly retry: {
        readonly maxAttempts: number;
        readonly baseDelayMs: number;
        readonly maxDelayMs: number;
        readonly jitter: boolean;
    };
    readonly logging: {
        readonly level: LogLevel;
        readonly enabled: boolean;
    };
}

export interface SecretRuntimeConfig {
    readonly resendApiKey?: string;
}

export interface RuntimeConfig {
    readonly public: PublicRuntimeConfig;
    readonly secrets: SecretRuntimeConfig;
}

export class ConfigError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "ConfigError";
    }
}

export function parseConfig(
    raw: Record<string, unknown>,
): RuntimeConfig {
    const parsed = rawEnvSchema.safeParse(raw);

    if (!parsed.success) {
        const summary = parsed.error.issues
            .map(issue => {
                const path = issue.path.join(".") || "config";
                return `${path}: ${issue.message}`;
            })
            .join("; ");

        throw new ConfigError(`Invalid runtime configuration: ${summary}`);
    }

    const v = parsed.data;

    return {
        public: {
            emailProvider: v.EMAIL_PROVIDER,
            emailFrom: v.EMAIL_FROM,
            requestTimeoutMs: v.REQUEST_TIMEOUT_MS,
            workerConcurrency: v.WORKER_CONCURRENCY,
            leaseDurationMs: v.LEASE_DURATION_MS,
            serviceSource: v.SERVICE_SOURCE,
            retry: {
                maxAttempts: v.RETRY_MAX_ATTEMPTS,
                baseDelayMs: v.RETRY_BASE_DELAY_MS,
                maxDelayMs: v.RETRY_MAX_DELAY_MS,
                jitter: v.RETRY_JITTER,
            },
            logging: {
                level: v.LOG_LEVEL,
                enabled: v.LOG_ENABLED,
            },
        },
        secrets: {
            ...(v.RESEND_API_KEY !== undefined
                ? { resendApiKey: v.RESEND_API_KEY }
                : {}),
        },
    };
}

export function toPublicConfig(
    config: RuntimeConfig,
): PublicRuntimeConfig {
    return config.public;
}
