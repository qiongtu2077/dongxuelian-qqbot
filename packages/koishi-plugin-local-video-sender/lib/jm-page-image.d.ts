export declare const JM_MAX_PAGE_EDGE = 3200;
export interface JmPageImage {
    data: Buffer;
    width: number;
    height: number;
}
export declare function getJmStripCount(scrambleId: number, photoId: number, fileName: string): number;
export declare function descrambleJmRows(source: Buffer, width: number, height: number, channels: number, strips: number): Buffer;
export declare function renderJmPage(source: Buffer, strips: number): Promise<JmPageImage>;
