type PrecomputeRecord = import('./report-records').ReportRecord;
interface CoverageItemLike extends Record<string, unknown> {
    file?: string;
    updatedAt?: string;
}
type DailyFinalInputLike = Record<string, unknown>;
declare function getPrecomputeIndexFile(date: string, channelKey: string): string;
declare function getPrecomputeCoverageFile(date: string, channelKey: string): string;
declare function getPrecomputeSlotDir(date: string, channelKey: string): string;
declare function getDailyFinalInputFile(date: string, channelKey: string): string;
declare function readPrecomputeIndex(date: string, channelKey: string, limit?: number): PrecomputeRecord[];
declare function listDailyCoverage(limit?: number): CoverageItemLike[];
declare function readDailyFinalInput(date: string, channelKey: string): DailyFinalInputLike | null;
declare function getPrecomputeSummary(): Record<string, unknown>;
declare const _default: {
    PRECOMPUTE_ROOT: string;
    INDEX_ROOT: string;
    COVERAGE_ROOT: string;
    SLOTS_ROOT: string;
    FINAL_INPUT_ROOT: string;
    getPrecomputeIndexFile: typeof getPrecomputeIndexFile;
    getPrecomputeCoverageFile: typeof getPrecomputeCoverageFile;
    getPrecomputeSlotDir: typeof getPrecomputeSlotDir;
    getDailyFinalInputFile: typeof getDailyFinalInputFile;
    readPrecomputeIndex: typeof readPrecomputeIndex;
    listDailyCoverage: typeof listDailyCoverage;
    readDailyFinalInput: typeof readDailyFinalInput;
    getPrecomputeSummary: typeof getPrecomputeSummary;
};
export = _default;
