export declare const JM_TRIGGER_PATTERN: RegExp;
export interface JmLoggerLike {
    warn(...args: unknown[]): void;
    info?(...args: unknown[]): void;
}
export interface JmContextLike {
    logger(name: string): JmLoggerLike;
}
export interface JmSessionLike {
    userId?: string | number;
    guildId?: string | number;
    channelId?: string | number;
    isDirect?: boolean;
    content?: string;
    send(message: unknown): Promise<unknown>;
}
export interface JmLimits {
    maxPages: number;
    concurrency: number;
}
export interface JmExtractDependencies {
    client?: import('./jm-api-client').JmClient;
    limits?: JmLimits;
}
export interface JmExtractPlan {
    pages: number;
    truncated: boolean;
}
export interface JmExtractOptions {
    client: import('./jm-api-client').JmClient;
    id: string;
    pdfPath: string;
    limits: JmLimits;
    signal: AbortSignal;
    logger: JmLoggerLike;
    onPlan?: (plan: JmExtractPlan) => Promise<void> | void;
}
export interface JmExtractResult {
    pages: number;
    skipped: number;
    bytes: number;
    truncated: boolean;
}
export declare function resolveJmLimits(): JmLimits;
export declare function getJmWorkdir(): string;
export declare function parseJmTrigger(content: string): string;
export declare function isJmPrivateSession(session: JmSessionLike): boolean;
export declare function describeJmError(error: unknown, signal?: AbortSignal): string;
export declare function extractJmToPdf(options: JmExtractOptions): Promise<JmExtractResult>;
export declare function handleJmExtractInput(ctx: JmContextLike, session: JmSessionLike, next: () => unknown, deps?: JmExtractDependencies): Promise<unknown>;
export declare function cleanupJmWorkspace(logger: JmLoggerLike): Promise<void>;
export declare function clearJmRuntimeState(): void;
