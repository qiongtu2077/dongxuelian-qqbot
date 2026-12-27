type LegacyEvidence = Pick<typeof import('../../chat/file-followup-evidence'), 'toolCallsIncludeAnalyzeFile' | 'toolResultsIncludeFileEvidence' | 'selectFileEvidenceResult' | 'resolveUnguardedFileFollowup' | 'buildFileEvidenceReply'>;
declare const guard: typeof import('./file-followup-state') & LegacyEvidence;
export = guard;
