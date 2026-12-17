import type { JmApiErrorCode, JmAlbumInfo, JmChapterRef, JmFetch, JmFetchResponse } from './jm-api-support';
export declare const JmApiError: typeof import("./jm-api-support").JmApiError;
export type { JmApiErrorCode, JmAlbumInfo, JmChapterRef, JmFetch, JmFetchResponse };
export declare const JM_API_DOMAINS: string[];
export declare const JM_IMAGE_DOMAINS: string[];
export interface JmClient {
    getAlbum(id: string): Promise<JmAlbumInfo>;
    getChapterImages(chapterId: string): Promise<string[]>;
    getScrambleId(chapterId: string): Promise<string>;
    downloadImage(chapterId: string, fileName: string, signal?: AbortSignal, target?: {
        filePath: string;
        attempt: number;
    }): Promise<Buffer | string>;
}
export interface JmClientOptions {
    fetchImpl?: JmFetch;
    now?: () => number;
    apiDomains?: string[];
    imageDomains?: string[];
    sleep?: (ms: number) => Promise<void>;
}
export declare function createJmClient(options?: JmClientOptions): JmClient;
