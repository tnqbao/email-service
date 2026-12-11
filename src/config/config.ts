import { z } from "zod";

const STRICT_INT_REGEX = /^-?\d+$/;

const BOOLEAN_TRUE_VALUES = new Set(["true", "1"]);
const BOOLEAN_FALSE_VALUES = new Set(["false", "0"]);

export const CONFIG_DEFAULTS = {
    EMAIL_PROVIDER: "resend",
    REQUEST_TIMEOUT_MS: 10_000,
    WORKER_CONCURRENCY: 5,
    RETRY_MAX_ATTEMPTS: 5,
    RETRY_BASE_DELAY_MS: 5_000,
    RETRY_MAX_DELAY_MS: 300_000,
    RETRY_JITTER: true,
    LOG_LEVEL: "info",
    LOG_ENABLED: true,
    LEASE_DURATION_MS: 60_000,
    SERVICE_SOURCE: "email-service",
} as const;

export const CONFIG_LIMITS = {
    REQUEST_TIMEOUT_MS: { MIN: 100, MAX: 120_000 },
    WORKER_CONCURRENCY: { MIN: 1, MAX: 100 },
    RETRY_MAX_ATTEMPTS: { MIN: 1, MAX: 20 },
    RETRY_BASE_DELAY_MS: { MIN: 100, MAX: 3_600_000 },
    RETRY_MAX_DELAY_MS: { MIN: 1_000, MAX: 43_200_000 },
    LEASE_DURATION_MS: { MIN: 5_000, MAX: 3_600_000 },
} as const;

function parseIntegerValue(val: number | string): number | null {
    if (typeof val === "number") {
        return Number.isSafeInteger(val) ? val : null;
    }

    const trimmed = val.trim();
    if (!STRICT_INT_REGEX.test(trimmed)) {
        return null;
    }

    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) ? parsed : null;
}

function parseStrictInt(fieldName: string, min: number, max: number) {
    return z
        .union([z.number(), z.string()])
        .transform((val, ctx): number => {
            const parsed = parseIntegerValue(val);
            if (parsed === null) {
                ctx.addIssue({
                    code: "custom",
                    message: `${fieldName} must be a valid safe integer`,
                });
                return z.NEVER;
            }
            return parsed;
        })
        .refine(n => n >= min, {
            message: `${fieldName} must be at least ${min}`,
        })
        .refine(n => n <= max, {
            message: `${fieldName} must be at most ${max}`,
        });
}

function parseBooleanValue(val: boolean | string): boolean | null {
    if (typeof val === "boolean") {
        return val;
    }

    const normalized = val.trim().toLowerCase();
    if (BOOLEAN_TRUE_VALUES.has(normalized)) {
        return true;
    }
    if (BOOLEAN_FALSE_VALUES.has(normalized)) {
        return false;
    }

    return null;
}

function parseStrictBoolean(fieldName: string) {
    return z
        .union([z.boolean(), z.string()])
        .transform((val, ctx): boolean => {
            const parsed = parseBooleanValue(val);
            if (parsed === null) {
                ctx.addIssue({
                    code: "custom",
                    message: `${fieldName} must be a valid boolean ("true", "false", "1", "0")`,
                });
                return z.NEVER;
            }
            return parsed;
        });
}

const rawEnvSchema = z
    .object({
        EMAIL_PROVIDER: z
            .enum(["resend", "ses", "smtp"])
            .default(CONFIG_DEFAULTS.EMAIL_PROVIDER),
        EMAIL_FROM: z.string().trim().min(1),
        RESEND_API_KEY: z.string().trim().min(1).optional(),
        REQUEST_TIMEOUT_MS: parseStrictInt(
            "REQUEST_TIMEOUT_MS",
            CONFIG_LIMITS.REQUEST_TIMEOUT_MS.MIN,
            CONFIG_LIMITS.REQUEST_TIMEOUT_MS.MAX,
        ).default(CONFIG_DEFAULTS.REQUEST_TIMEOUT_MS),
        WORKER_CONCURRENCY: parseStrictInt(
            "WORKER_CONCURRENCY",
            CONFIG_LIMITS.WORKER_CONCURRENCY.MIN,
            CONFIG_LIMITS.WORKER_CONCURRENCY.MAX,
        ).default(CONFIG_DEFAULTS.WORKER_CONCURRENCY),
        RETRY_MAX_ATTEMPTS: parseStrictInt(
            "RETRY_MAX_ATTEMPTS",
            CONFIG_LIMITS.RETRY_MAX_ATTEMPTS.MIN,
            CONFIG_LIMITS.RETRY_MAX_ATTEMPTS.MAX,
        ).default(CONFIG_DEFAULTS.RETRY_MAX_ATTEMPTS),
        RETRY_BASE_DELAY_MS: parseStrictInt(
            "RETRY_BASE_DELAY_MS",
            CONFIG_LIMITS.RETRY_BASE_DELAY_MS.MIN,
            CONFIG_LIMITS.RETRY_BASE_DELAY_MS.MAX,
        ).default(CONFIG_DEFAULTS.RETRY_BASE_DELAY_MS),
        RETRY_MAX_DELAY_MS: parseStrictInt(
            "RETRY_MAX_DELAY_MS",
            CONFIG_LIMITS.RETRY_MAX_DELAY_MS.MIN,
            CONFIG_LIMITS.RETRY_MAX_DELAY_MS.MAX,
        ).default(CONFIG_DEFAULTS.RETRY_MAX_DELAY_MS),
        RETRY_JITTER: parseStrictBoolean("RETRY_JITTER").default(
            CONFIG_DEFAULTS.RETRY_JITTER,
        ),
        LOG_LEVEL: z
            .enum(["debug", "info", "warn", "error"])
            .default(CONFIG_DEFAULTS.LOG_LEVEL),
        LOG_ENABLED: parseStrictBoolean("LOG_ENABLED").default(
            CONFIG_DEFAULTS.LOG_ENABLED,
        ),
        LEASE_DURATION_MS: parseStrictInt(
            "LEASE_DURATION_MS",
            CONFIG_LIMITS.LEASE_DURATION_MS.MIN,
            CONFIG_LIMITS.LEASE_DURATION_MS.MAX,
        ).default(CONFIG_DEFAULTS.LEASE_DURATION_MS),
        SERVICE_SOURCE: z
            .string()
            .trim()
            .min(1)
            .default(CONFIG_DEFAULTS.SERVICE_SOURCE),
    })
    .superRefine((data, ctx) => {
        const missingResendKey =
            data.EMAIL_PROVIDER === "resend" && !data.RESEND_API_KEY;
        if (missingResendKey) {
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
