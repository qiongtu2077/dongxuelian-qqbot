import type { TraceRecord, TraceStatus } from './types';
interface Part {
    file: string;
    bytes: number;
}
export interface TraceSummary extends Pick<TraceRecord, 'channelId' | 'direct' | 'senderId' | 'senderName' | 'messageTypes' | 'trigger' | 'firstConfirmedAt'> {
    taskIds?: string[];
    reasons?: string[];
    signals?: Pick<TraceRecord['events'][number], 'code' | 'at' | 'reason' | 'target' | 'model' | 'provider' | 'purpose' | 'requestId' | 'fallback'>[];
}
export interface TraceLocation {
    summary?: TraceSummary;
    id: string;
    at: number;
    updatedAt: number;
    status: TraceStatus;
    reason: string;
    part: Part;
    offset: number;
    length: number;
}
export interface DailyCounts {
    day: string;
    anonymous: number;
    exceptions: Partial<Record<TraceStatus, number>>;
}
interface TraceManifest {
    parts: Part[];
    daily: DailyCounts[];
    incomplete: boolean;
    dropped: number;
    removed: number;
}
export interface TraceIndex {
    meta: TraceManifest;
    rows: Map<string, TraceLocation>;
    dirty: Set<Part>;
    obsolete: string[];
    bytes: number;
    expires: number;
}
export declare function loadTraceIndex(dir: string, writer?: boolean): Promise<TraceIndex>;
/** 只读取目标记录所占的字节。分段轮转或被截断时明确标记缺失，绝不返回其他记录。 */
export declare function readIndexedRows(dir: string, index: TraceIndex, positions: TraceLocation[]): Promise<TraceRecord[]>;
/** 在一次异步写入内合并相邻快照，跨分段时切批。清单未提交前读进程看不到新字节。 */
export declare function appendTraceRows(dir: string, index: TraceIndex, rows: TraceRecord[], segmentBytes: number): Promise<void>;
/** 原子发布清单后再删除已替换文件，清理失败时下次启动会回收孤立分段。 */
export declare function commitTraceIndex(dir: string, index: TraceIndex, compact: boolean): Promise<void>;
export {};
