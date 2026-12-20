import { createTraceStore } from './storage';
import type { TraceCode, TraceFields, TraceRecord } from './types';
interface TraceSession {
    content?: string;
    userId?: string;
    messageId?: string;
    selfId?: string;
    guildId?: string;
    channelId?: string;
    author?: {
        id?: string;
        nick?: string;
        name?: string;
    };
    bot?: {
        selfId?: string;
    };
    isDirect?: boolean;
    type?: string;
}
interface MessageFeatures {
    hasVisual: boolean;
    hasFile: boolean;
    hasAudio: boolean;
    hasOnlyForwardShell: boolean;
    replyToId: string;
}
type Writer = ReturnType<typeof createTraceStore>;
export declare function installMessageTraces(warn: (reason: string) => void): () => Promise<void>;
export declare function flushMessageTraces(): Promise<void>;
export declare function countDisabledMessage(): void;
declare class MessageTrace {
    private readonly store;
    readonly row: TraceRecord;
    private closed;
    private queued;
    private deferred;
    private waitingNotice;
    private finished;
    constructor(store: Writer, session: TraceSession);
    private publish;
    private end;
    event(code: TraceCode, fields?: TraceFields): void;
    exit(): void;
    cancel(reason: string): void;
    stopDeferred(reason: string): void;
}
export declare function currentMessageTrace(): MessageTrace | undefined;
export declare function runWithMessageTrace<T>(trace: MessageTrace | undefined, fn: () => T): T;
export declare function traceEvent(code: TraceCode, fields?: TraceFields): void;
export declare function traceMessageType(info: MessageFeatures, forwarded: boolean): void;
export declare function deferMessageTrace(): (reason: string) => void;
export declare function traceMiddleware<S extends TraceSession>(handler: (session: S, next: () => unknown) => Promise<unknown>): (session: S, next: () => unknown) => Promise<unknown>;
export {};
