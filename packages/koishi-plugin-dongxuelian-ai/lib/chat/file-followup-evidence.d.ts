type BuildFollowupState = typeof import('../media/file/file-followup-state').buildFileFollowupState;
type FileFollowupState = Awaited<ReturnType<BuildFollowupState>>;
type FileFollowupContext = NonNullable<Parameters<BuildFollowupState>[2]>;
interface ToolCallLike {
    id?: string;
    function?: {
        name?: string;
    };
}
interface ToolResultLike {
    tool_call_id?: string;
    content?: unknown;
}
declare function toolCallsIncludeAnalyzeFile(toolCalls?: ToolCallLike[]): boolean;
declare function isTerminalFileEvidence(text?: string): boolean;
declare function formatTerminalFileEvidence(evidence?: string): string;
declare function toolResultsIncludeFileEvidence(results?: ToolResultLike[], toolCalls?: ToolCallLike[]): boolean;
declare function selectFileEvidenceResult(results?: ToolResultLike[], toolCalls?: ToolCallLike[]): string;
declare function resolveUnguardedFileFollowup(state?: FileFollowupState, context?: FileFollowupContext): Promise<string | null>;
declare function buildFileEvidenceReply(fileEvidence?: string, _targetFile?: FileFollowupState['targetFile']): string;
declare const _default: {
    toolCallsIncludeAnalyzeFile: typeof toolCallsIncludeAnalyzeFile;
    toolResultsIncludeFileEvidence: typeof toolResultsIncludeFileEvidence;
    selectFileEvidenceResult: typeof selectFileEvidenceResult;
    resolveUnguardedFileFollowup: typeof resolveUnguardedFileFollowup;
    buildFileEvidenceReply: typeof buildFileEvidenceReply;
    isTerminalFileEvidence: typeof isTerminalFileEvidence;
    formatTerminalFileEvidence: typeof formatTerminalFileEvidence;
};
export = _default;
