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
export declare function createJmPdfWriter(filePath: string): Promise<JmPdfWriter>;
