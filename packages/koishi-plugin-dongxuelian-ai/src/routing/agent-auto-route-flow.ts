/**
 * MODULE: agent-auto-route-flow
 * 职责: 判断 QQ 消息是否进入 Agent 并提交后台任务。
 * 边界: 返回任务回执，不发送消息或直接执行 Agent。
 * 状态: 无模块级状态。
 */
const { heuristicRoute, buildExplicitSearchRunOptions } = require('../agent/router') as typeof import('../agent/router')
const { getAgentConfig } = require('../agent/config') as typeof import('../agent/config')
import { assertChatTurnActive, outsideChatTurn } from '../lifecycle/chat-turn-budget'
const { hasAdminPermission, isJailbreakAttempt, sanitizeUserInput } = require('../core/utils') as typeof import('../core/utils')
const { logDebug } = require('../core/logging-config') as typeof import('../core/logging-config')
const { submitAgentWorkerTask } = require('../agent/worker-submission') as typeof import('../agent/worker-submission')
const { createAgentRunWorkerPayload } = require('../resource-workers/agent-payload') as typeof import('../resource-workers/agent-payload')
const { createChatPromptForwardSummaryMessage } = require('../chat/chat-prompt-builder') as typeof import('../chat/chat-prompt-builder')

interface LoggerLike {
  info(message: string): void
  warn(message: string): void
}

interface AutoRouteContext {
  logger(name: string): LoggerLike
  [key: string]: unknown
}

interface AutoRouteSession {
  userId?: string
  selfId?: string
  content?: string
  author?: { id?: string }
  event?: {
    user?: { id?: string }
    message?: unknown[] | { elements?: unknown[]; content?: unknown[] }
  }
  bot?: { selfId?: string }
}

interface HandleAgentAutoRouteInput {
  ctx: AutoRouteContext
  liveSession: AutoRouteSession
  channelKey: string
  currentUserId: string
  userName: string
  userText: string
  forwardSummaryText?: string
  recentUserMessages?: string[]
  searchContext?: ReturnType<typeof import('./search-context').buildPrivateSearchContext>
  configureAgentQueue: (queue: Record<string, unknown>) => void
}

interface HandleAgentAutoRouteResult {
  handled: boolean
  reply?: string
}

interface AutoRouteErrorLike {
  code?: string
  message?: string
}

function getAutoRouteErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String((error as AutoRouteErrorLike)?.message || error)
}

// 显式工具请求直接排入后台，保留本条消息引用的文本记录。
async function handleAgentAutoRoute({
  ctx,
  liveSession,
  channelKey,
  currentUserId,
  userName,
  userText,
  forwardSummaryText,
  recentUserMessages,
  searchContext,
  configureAgentQueue,
}: HandleAgentAutoRouteInput): Promise<HandleAgentAutoRouteResult> {
  let route = heuristicRoute(userText, 'qq', { recentUserMessages, searchContext })
  if (isJailbreakAttempt(sanitizeUserInput(userText))) route = { useAgent: false, reason: 'jailbreak-chat-guard' }
  if (!route.useAgent) return { handled: false }

  logDebug(ctx, 'agent', `auto-route reason=${route.reason} channel=${channelKey}`)
  const searchRunOptions = buildExplicitSearchRunOptions(userText, { recentUserMessages, searchContext })
  const agentConfig = getAgentConfig()
  configureAgentQueue(agentConfig.queue || {})
  try {
    const forwardMaterial = createChatPromptForwardSummaryMessage(forwardSummaryText)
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
    }
    assertChatTurnActive()
    const submission = outsideChatTurn(() => submitAgentWorkerTask({
      channel: 'qq',
      channelKey,
      userId: currentUserId,
      timeoutMs: agentConfig.queue?.timeoutMs,
      maxActivePerUser: agentConfig.queue?.maxPendingPerUser,
      acceptedMessageMode: 'silent',
      blockedMessageMode: 'natural',
      payload: { entry: 'qq-auto-route', reason: route.reason || '', agentWorker: createAgentRunWorkerPayload('qq-auto-route', agentRunInput) },
    }))
    return { handled: true, reply: submission.message }
  } catch (error) {
    const errorLike = error && typeof error === 'object' ? error as AutoRouteErrorLike : {}
    const code = errorLike.code ? String(errorLike.code) : ''
    if (code === 'AGENT_QUEUE_FULL' || code === 'AGENT_QUEUE_REJECTED') {
      return { handled: true, reply: getAutoRouteErrorMessage(error) }
    }
    ctx.logger('dongxuelian-ai').warn(`agent auto-route failed: ${getAutoRouteErrorMessage(error)}`)
    return { handled: true, reply: 'Agent 暂时不可用。' }
  }
}

export = {
  handleAgentAutoRoute,
}
