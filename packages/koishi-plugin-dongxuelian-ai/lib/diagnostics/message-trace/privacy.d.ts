import type { TraceCode, TraceEvent, TraceFields, TraceRecord } from './types';
export declare function previewText(value?: string): string | undefined;
export declare function traceIdentifier(value: unknown): string | undefined;
export declare function safeTraceEvent(code: TraceCode, fields: TraceFields, at?: number): TraceEvent;
export declare function copyTraceSummary(row: TraceRecord): string;
