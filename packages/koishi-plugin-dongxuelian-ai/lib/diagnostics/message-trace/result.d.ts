/**
 * MODULE: 基于实际观察到的消息、模型和协议事件归并处理结果。
 * 不解析日志措辞，不发送消息。阶段结束和协议确认分开记录。
 */
import type { TraceEvent, TraceRecord } from './types';
export declare function finishTrace(row: TraceRecord): void;
export declare function applySendEvent(row: TraceRecord, event: TraceEvent): void;
