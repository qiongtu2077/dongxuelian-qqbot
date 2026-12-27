"use strict";
/**
 * MODULE: agent-auto-route-flow
 * 职责: 判断 QQ 消息是否进入 Agent 并提交后台任务。
 * 边界: 返回任务回执，不发送消息或直接执行 Agent。
 * 状态: 无模块级状态。
 */
const { heuristicRoute, buildExplicitSearchRunOptions } = require('../agent/router');
const { getAgentConfig } = require('../agent/config');
const chat_turn_budget_1 = require("../lifecycle/chat-turn-budget");
const { hasAdminPermission, isJailbreakAttempt, sanitizeUserInput } = require('../core/utils');
const { logDebug } = require('../core/logging-config');
const { submitAgentWorkerTask } = require('../agent/worker-submission');
const { createAgentRunWorkerPayload } = require('../resource-workers/agent-payload');
const { createChatPromptForwardSummaryMessage } = require('../chat/chat-prompt-builder');
function getAutoRouteErrorMessage(error) {
    return error instanceof Error ? error.message : String(error?.message || error);
}
// 显式工具请求直接排入后台，保留本条消息引用的文本记录。
async function handleAgentAutoRoute({ ctx, liveSession, channelKey, currentUserId, userName, userText, forwardSummaryText, recentUserMessages, searchContext, configureAgentQueue, }) {
    let route = heuristicRoute(userText, 'qq', { recentUserMessages, searchContext });
    if (isJailbreakAttempt(sanitizeUserInput(userText)))
        route = { useAgent: false, reason: 'jailbreak-chat-guard' };
    if (!route.useAgent)
        return { handled: false };
    logDebug(ctx, 'agent', `auto-route reason=${route.reason} channel=${channelKey}`);
    const searchRunOptions = buildExplicitSearchRunOptions(userText, { recentUserMessages, searchContext });
    const agentConfig = getAgentConfig();
    configureAgentQueue(agentConfig.queue || {});
    try {
        const forwardMaterial = createChatPromptForwardSummaryMessage(forwardSummaryText);
        const agentRunInput = {
            userMessage: forwardMaterial ? userText : searchRunOptions.agentUserMessage || userText,
            userName,
            userId: currentUserId,
            channelKey,
            channel: 'qq',
            agentMode: true,
            isAdmin: hasAdminPermission(liveSession),
            ...searchRunOptions,
            ...(forwardMaterial ? { forwardMaterialNote: forwardMaterial.content } : {}),
        };
        (0, chat_turn_budget_1.assertChatTurnActive)();
        const submission = (0, chat_turn_budget_1.outsideChatTurn)(() => submitAgentWorkerTask({
            channel: 'qq',
            channelKey,
            userId: currentUserId,
            timeoutMs: agentConfig.queue?.timeoutMs,
            maxActivePerUser: agentConfig.queue?.maxPendingPerUser,
            acceptedMessageMode: 'silent',
            blockedMessageMode: 'natural',
            payload: { entry: 'qq-auto-route', reason: route.reason || '', agentWorker: createAgentRunWorkerPayload('qq-auto-route', agentRunInput) },
        }));
        return { handled: true, reply: submission.message };
    }
    catch (error) {
        const errorLike = error && typeof error === 'object' ? error : {};
        const code = errorLike.code ? String(errorLike.code) : '';
        if (code === 'AGENT_QUEUE_FULL' || code === 'AGENT_QUEUE_REJECTED') {
            return { handled: true, reply: getAutoRouteErrorMessage(error) };
        }
        ctx.logger('dongxuelian-ai').warn(`agent auto-route failed: ${getAutoRouteErrorMessage(error)}`);
        return { handled: true, reply: 'Agent 暂时不可用。' };
    }
}
module.exports = {
    handleAgentAutoRoute,
};
