declare const createReportAnalysisDiagnostics: typeof import("koishi-plugin-dongxuelian-ai/lib/daily-precompute/report-analysis").createReportAnalysisDiagnostics;
type AnalysisRuntime = import('./complete-input').AnalysisRuntime;
interface AnalysisOptions {
    deadlineMs?: number;
    workDeadlineMs?: number;
    stageSoftDeadlinesMs?: AnalysisRuntime['stageSoftDeadlinesMs'];
    signal?: AbortSignal;
    now?: () => number;
    onProgress?: AnalysisRuntime['onProgress'];
    onUnitCompleted?: AnalysisRuntime['onUnitCompleted'];
    onUnitFailed?: AnalysisRuntime['onUnitFailed'];
    maxRequestCount?: number;
}
interface ReportMessage {
    analysisId?: number;
    ts?: number;
    time?: string;
    user?: string;
    sender?: string;
    nickname?: string;
    userId?: string | number;
    content?: string;
}
interface TopMember {
    userId?: string | number;
    name?: string;
    msgCount?: number;
}
interface ReportData {
    totalMessages?: number;
    activeMembers?: number;
    emojiCount?: number;
    totalChars?: number;
    peakHour?: string;
    topMembers?: TopMember[];
    messages?: ReportMessage[];
    precomputedContext?: string;
    precomputedCoverageRate?: number;
    windowMessageCount?: number;
    sourceCompleteness?: AnalysisMeta['sourceCompleteness'];
    reportPeriod?: AnalysisMeta['reportPeriod'];
    periodBackfilled?: boolean;
}
type AnalysisResult = ReturnType<typeof import('./models').createDefaultAnalysisResult>;
type AnalysisMeta = ReturnType<typeof createReportAnalysisDiagnostics>;
type UserTitle = AnalysisResult['userTitles'][number];
type QualityReview = NonNullable<AnalysisResult['qualityReview']>;
type BasicAnalysis = Pick<AnalysisResult, 'topics' | 'goldenQuotes'>;
type FullSectionAnalysis = {
    userTitles: UserTitle[];
    qualityReview: QualityReview;
};
type FullAnalysis = BasicAnalysis & FullSectionAnalysis;
declare function buildFallbackBasicAnalysis(data: ReportData | null | undefined): BasicAnalysis;
declare function buildFallbackFullAnalysis(data: ReportData | null | undefined): FullAnalysis;
declare function analyzeWithAI(data: ReportData, full?: boolean, options?: AnalysisOptions): Promise<AnalysisResult>;
declare const _default: {
    analyzeWithAI: typeof analyzeWithAI;
    buildFallbackFullAnalysis: typeof buildFallbackFullAnalysis;
    buildFallbackBasicAnalysis: typeof buildFallbackBasicAnalysis;
};
export = _default;
