import type { DailyCounts, TraceIndex, TraceLocation } from './segments';
import type { TraceRecord, TraceStatus } from './types';
export interface TraceStoreOptions {
    maxQueue?: number;
    maxRecords?: number;
    maxBytes?: number;
    segmentBytes?: number;
    now?: () => number;
    onError?: (reason: string) => void;
}
interface TraceStore {
    enqueue(row: TraceRecord): void;
    anonymous(): void;
    flush(): Promise<void>;
    close(): Promise<void>;
}
/** 给一个独立的追踪目录创建机器人写方。 */
export declare function createTraceStore(dir: string, options?: TraceStoreOptions): TraceStore;
export interface TraceQuery {
    page?: number;
    limit?: number;
    from?: number;
    to?: number;
    id?: string;
    ids?: ReadonlySet<string>;
    status?: TraceStatus;
    includeSkipped?: boolean;
    channelId?: string;
    direct?: boolean;
    sender?: string;
    messageType?: string;
    trigger?: string;
    reason?: string;
    taskId?: string;
    metric?: 'received' | 'replied' | 'failed' | 'latency' | 'unknown' | 'partial';
    includePreview?: boolean;
    now?: () => number;
}
export interface TracePage {
    items: TraceRecord[];
    total: number;
    page: number;
    limit: number;
    incomplete: boolean;
    dropped: number;
    removed: number;
    oldestAt: number | null;
    daily: DailyCounts[];
}
export declare function matchesTraceMetric(ref: TraceLocation, metric: TraceQuery['metric']): boolean;
export declare function readTraceWindow(dir: string, now: number): Promise<{
    index: TraceIndex;
    rows: TraceLocation[];
}>;
/** 控制台不共享机器人进程内存，读取已提交清单与当前页。文件缺失时如实返回不完整标志。 */
export declare function readTracePage(dir: string, query?: TraceQuery): Promise<TracePage>;
export {};
