declare function tryUpdatePrecomputeCoverageIncrementally(date: string, channelKey: string): Record<string, unknown> | null;
declare function updatePrecomputeCoverage(date: string, channelKey: string): Record<string, unknown>;
declare function readDailyCoverage(date: string, channelKey: string): Record<string, unknown>;
declare const _default: {
    readDailyCoverage: typeof readDailyCoverage;
    updatePrecomputeCoverage: typeof updatePrecomputeCoverage;
    tryUpdatePrecomputeCoverageIncrementally: typeof tryUpdatePrecomputeCoverageIncrementally;
};
export = _default;
