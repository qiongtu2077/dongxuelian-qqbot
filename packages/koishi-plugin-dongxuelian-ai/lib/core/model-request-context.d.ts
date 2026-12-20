export interface ModelTimeBudget {
    deadline: number;
    primaryMs: number;
    fallbackMs: number;
    fallbackReserveMs: number;
}
export type ModelTraceCode = 'model.attempt' | 'model.success' | 'model.failure' | 'model.empty' | 'model.fallback';
export type ModelTraceFields = {
    requestId: string;
    purpose: 'chat' | 'vision' | 'topic_switch' | 'identity_judge' | 'retaliation_score';
    provider: string;
    model: string;
    attempt: number;
    fallback: boolean;
    elapsedMs?: number;
    reason?: string;
};
export interface ModelRequestContext {
    signal: AbortSignal;
    deadline: number;
    assertActive(): void;
    sendWindow(): number;
    modelBudget(): ModelTimeBudget;
    extendTextFallback(): void;
    own<T>(promise: Promise<T>): Promise<T>;
    event(name: string, detail?: Record<string, string | number | boolean | null | undefined>): void;
    traceModel?(code: ModelTraceCode, fields: ModelTraceFields): void;
}
export declare function runWithModelRequestContext<T>(context: ModelRequestContext, fn: () => T): T;
export declare function outsideModelRequestContext<T>(fn: () => T): T;
export declare function currentModelRequestContext(): ModelRequestContext | undefined;
