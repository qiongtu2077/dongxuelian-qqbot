declare const readRuntimeEvents: typeof import("koishi-plugin-dongxuelian-ai/lib/diagnostics/message-trace/runtime").readRuntimeEvents;
declare const queryTraceOverview: typeof import("koishi-plugin-dongxuelian-ai/lib/diagnostics/message-trace/query").queryTraceOverview;
type RuntimeRow = Awaited<ReturnType<typeof readRuntimeEvents>>['rows'][number];
type Observation = Awaited<ReturnType<typeof queryTraceOverview>>['observations'][number];
export declare const categories: {
    service: string;
    protocol: string;
    model: string;
    message: string;
    resource: string;
    media: string;
    config: string;
};
export type Category = keyof typeof categories;
export interface Signal {
    id: string;
    at: number;
    code: string;
    category: Category;
    object: string;
    objectLabel: string;
    title: string;
    reason: string;
    impact: string;
    action: string;
    traceId?: string;
    group?: string;
    failed?: boolean;
    unknown?: boolean;
    recoveredMs?: number;
    resolves?: string;
    runtime?: boolean;
    fault?: boolean;
}
export declare function describeRuntime(row: RuntimeRow): Signal;
export declare function collectSignals(observations: Observation[], events: RuntimeRow[]): Signal[];
export {};
