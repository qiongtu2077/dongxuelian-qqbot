"use strict";
/**
 * MODULE: 文件追问取证守卫兼容入口。
 * 职责: 保留旧 deep require 路径；真实状态判断与取证桥接分别归属到 state/evidence 模块。
 * 边界: 新代码不应依赖本兼容壳作为主路径。
 */
const state = require('./file-followup-state');
const evidence = require('../../chat/file-followup-evidence');
const guard = {
    looksLikeFileFollowup: state.looksLikeFileFollowup,
    toolCallsIncludeAnalyzeFile: evidence.toolCallsIncludeAnalyzeFile,
    toolResultsIncludeFileEvidence: evidence.toolResultsIncludeFileEvidence,
    selectFileEvidenceResult: evidence.selectFileEvidenceResult,
    selectActiveFileAnchor: state.selectActiveFileAnchor,
    buildFileFollowupState: state.buildFileFollowupState,
    resolveUnguardedFileFollowup: evidence.resolveUnguardedFileFollowup,
    buildFileEvidenceReply: evidence.buildFileEvidenceReply,
};
module.exports = guard;
