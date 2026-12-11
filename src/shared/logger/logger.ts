import type { LogLevel } from "@/config/config";

export interface LogContext {
    readonly requestId?: string;
    readonly requestSource?: string;
    readonly queueMessageId?: string;
    readonly provider?: string;
    readonly status?: string;
    readonly attempt?: number;
    readonly durationMs?: number;
    readonly errorCode?: string;
    readonly [key: string]: unknown;
}

export interface Logger {
    debug(message: string, context?: LogContext): void;
    info(message: string, context?: LogContext): void;
    warn(message: string, context?: LogContext): void;
    error(message: string, context?: LogContext): void;
}

export interface LoggerOptions {
    readonly level: LogLevel;
    readonly enabled: boolean;
    readonly sink?: (line: string) => void;
    readonly now?: () => Date;
}

const LEVEL_WEIGHT: Readonly<Record<LogLevel, number>> = {
    debug: 10,
    info: 20,
    warn: 30,
    error: 40,
};

const FORBIDDEN_KEY_PATTERNS: readonly string[] = [
    "apikey",
    "api_key",
    "authorization",
    "token",
    "secret",
    "password",
    "otp",
    "variables",
    "html",
    "text",
    "body",
    "recipient",
    "email",
    "to",
];

function isForbiddenKey(key: string): boolean {
    const lower = key.toLowerCase();
    return FORBIDDEN_KEY_PATTERNS.some(
        pattern => lower === pattern || lower.includes(pattern),
    );
}

function isLoggablePrimitive(value: unknown): boolean {
    return (
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean"
    );
}

function sanitizeContext(
    context?: LogContext,
): Record<string, unknown> | undefined {
    if (!context) {
        return undefined;
    }

    const sanitized: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(context)) {
        const shouldSkip =
            value === undefined ||
            isForbiddenKey(key) ||
            !isLoggablePrimitive(value);
        if (shouldSkip) {
            continue;
        }

        sanitized[key] = value;
    }

    return Object.keys(sanitized).length > 0 ? sanitized : undefined;
}

export class StructuredLogger implements Logger {
    private readonly minWeight: number;
    private readonly sink: (line: string) => void;
    private readonly now: () => Date;

    constructor(private readonly options: LoggerOptions) {
        this.minWeight = LEVEL_WEIGHT[options.level];
        this.sink = options.sink ?? (line => console.log(line));
        this.now = options.now ?? (() => new Date());
    }

    debug(message: string, context?: LogContext): void {
        this.log("debug", message, context);
    }

    info(message: string, context?: LogContext): void {
        this.log("info", message, context);
    }

    warn(message: string, context?: LogContext): void {
        this.log("warn", message, context);
    }

    error(message: string, context?: LogContext): void {
        this.log("error", message, context);
    }

    private log(
        level: LogLevel,
        message: string,
        context?: LogContext,
    ): void {
        if (!this.options.enabled || LEVEL_WEIGHT[level] < this.minWeight) {
            return;
        }

        const safeContext = sanitizeContext(context);
        const entry: Record<string, unknown> = {
            timestamp: this.now().toISOString(),
            level,
            message,
            ...(safeContext ?? {}),
        };

        this.sink(JSON.stringify(entry));
    }
}
