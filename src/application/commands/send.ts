export interface SendCommand {
    readonly requestId: string;
    readonly requestSource: string;
    readonly to: string;
    readonly template: string;
    readonly variables: Record<string, unknown>;
}