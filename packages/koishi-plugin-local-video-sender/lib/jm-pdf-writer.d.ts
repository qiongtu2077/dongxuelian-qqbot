export declare const JM_MAX_PDF_BYTES = 500000000;
export declare class JmPdfSizeError extends Error {
    constructor(maxBytes: number);
}
export interface JmPdfPage {
    data: Buffer;
    width: number;
    height: number;
}
export interface JmPdfWriter {
    addPage(page: JmPdfPage): Promise<void>;
    finish(): Promise<{
        bytes: number;
        pages: number;
    }>;
    close(): Promise<void>;
}
export declare function createJmPdfWriter(filePath: string, maxBytes?: number): Promise<JmPdfWriter>;
