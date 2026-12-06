export declare const JM_ID_PATTERN: RegExp;
export declare const JM_IMAGE_NAME_PATTERN: RegExp;
export type JmApiErrorCode = 'not-found' | 'blocked' | 'unavailable' | 'invalid';
export declare class JmApiError extends Error {
    readonly code: JmApiErrorCode;
    constructor(code: JmApiErrorCode, message: string);
}
export interface JmFetchResponse {
    status: number;
    headers: {
        get(name: string): string | null;
        getSetCookie?(): string[];
    };
    text(): Promise<string>;
    arrayBuffer(): Promise<ArrayBuffer>;
    body?: {
        getReader(): {
            read(): Promise<{
                done: boolean;
                value?: Uint8Array;
            }>;
            cancel(): Promise<void>;
        };
    } | null;
}
export interface JmFetchInit {
    headers: Record<string, string>;
    signal: AbortSignal;
    redirect: 'manual';
}
export type JmFetch = (url: string, init: JmFetchInit) => Promise<JmFetchResponse>;
export interface JmChapterRef {
    id: string;
    sort: number;
}
export interface JmAlbumInfo {
    id: string;
    name: string;
    seriesId: string;
    chapters: JmChapterRef[];
}
export declare function md5Hex(text: string): string;
export declare function getErrorMessage(error: unknown): string;
export declare function asRecord(value: unknown): Record<string, unknown> | null;
export declare function toJmApiError(error: unknown): JmApiError;
export declare function assertJmId(value: string): void;
export declare function httpStatusError(status: number): JmApiError;
export declare function decodeApiData(data: unknown, ts: string): unknown;
export declare function parseJson(text: string): unknown;
export declare function createRequestSignal(timeoutMs: number, outer: AbortSignal | undefined): {
    signal: AbortSignal;
    dispose(): void;
};
export declare function readLimitedBytes(response: JmFetchResponse, maxBytes: number): Promise<Buffer>;
export declare function collectCookies(response: JmFetchResponse): string;
export declare function parseImageHost(value: unknown): string;
export declare function parseChapters(value: unknown, albumId: string): JmChapterRef[];
export declare function parseScrambleId(text: string, fallback: string): string;
