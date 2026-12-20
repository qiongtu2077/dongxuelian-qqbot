import type { TraceFields } from './types';
type SendKind = NonNullable<TraceFields['kind']>;
export declare function observeSend<T>(send: () => T, kind: SendKind, part?: number, internal?: boolean): T;
export declare function hasSendReceipt(receipt: unknown, internal?: boolean): boolean;
export declare function traceSendResult(receipt: unknown, kind: SendKind, part?: number, internal?: boolean): void;
export declare function traceSendFailure(error: unknown, kind: SendKind, part?: number): void;
export {};
