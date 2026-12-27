type PrecomputeRecord = import('./report-records').ReportRecord;
type PrecomputeIndexInput = Omit<import('./report-records').ReportRecordInput, 'timestamp'> & {
    date?: string;
    channelKey: string;
    timestamp?: number;
};
declare function precomputeEventFile(date?: Date): string;
declare function writePrecomputeEvent(event: string, data?: Record<string, unknown>): void;
declare function appendPrecomputeIndex(input: PrecomputeIndexInput): PrecomputeRecord | null;
declare const _default: {
    PRECOMPUTE_ROOT: string;
    INDEX_ROOT: string;
    COVERAGE_ROOT: string;
    precomputeEventFile: typeof precomputeEventFile;
    writePrecomputeEvent: typeof writePrecomputeEvent;
    getPrecomputeIndexFile: (date: string, channelKey: string) => string;
    getPrecomputeCoverageFile: (date: string, channelKey: string) => string;
    appendPrecomputeIndex: typeof appendPrecomputeIndex;
    readPrecomputeIndex: (date: string, channelKey: string, limit?: number) => import("./report-records").ReportRecord[];
    updatePrecomputeCoverage: (date: string, channelKey: string) => Record<string, unknown>;
};
export = _default;
