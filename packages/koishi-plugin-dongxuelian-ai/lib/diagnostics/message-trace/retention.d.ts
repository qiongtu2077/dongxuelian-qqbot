/**
 * MODULE: 消息追踪的匿名日统计与明细保留策略。
 * 边界: 不访问磁盘，不保留统计对象的身份；清除明细不反向扣除历史日统计。
 * 状态: 直接维护调用者持有的索引与最早到期时间。
 */
import type { DailyCounts, TraceIndex, TraceLocation } from './segments';
import type { TraceRecord } from './types';
/** 包含今天在内只保留最近三十个日历日，按日期计算以兼容当地夏令时。 */
export declare function retainTraceDays(days: DailyCounts[], now: number): DailyCounts[];
/** 按接收时间统计。终态更新时只改变异常分类，不以快照数计数。 */
export declare function recordTraceStats(index: TraceIndex, rows: TraceRecord[], anonymous?: Map<number, number>): void;
/** 从原始接收时间起算，更新快照或进程重启均不延长隐私保留期。 */
export declare function expiresAt(row: Pick<TraceLocation, 'status' | 'at'>): number;
/** 先删过期明细，再按接收顺序满足数量和容量两个上限。返回是否需要压缩分段。 */
export declare function maintainTraceIndex(index: TraceIndex, now: number, maxRecords: number, maxBytes: number): boolean;
