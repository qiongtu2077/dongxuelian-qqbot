/* ==========================================================================
 * MODULE: plugin-lifecycle
 * 职责: 注册插件 ready / dispose 生命周期、启动期缓存恢复与周期性敏感扫描。
 * 边界: 不注册消息 middleware、不发送消息、不处理聊天/随机/Agent 路由决策。
 * 状态: 仅持有 sensitiveTimer；其他定时器由 startup-schedulers / agent cron 自己持有。
 * ========================================================================== */
import { createHash } from 'node:crypto'
import { stringifyError } from '../core/values'
const fsSync = require('fs')
import { cancelChatTurnStages } from './chat-turn-budget'
import { recordRuntime } from '../diagnostics/message-trace/runtime'
const { openGroupSceneWrites, closeGroupSceneWrites } = require('../routing/group-scene-index') as typeof import('../routing/group-scene-index')
const { clearTopicSwitchLocks } = require('../chat/chat-topic-switch') as typeof import('../chat/chat-topic-switch')
const path = require('path')
const {
  DATA_DIR,
  PLUGIN_VERSION,
  THINKING_MODE_FILE,
  POLITICAL_DETECT_FILE,
} = require('../core/constants') as typeof import('../core/constants')
const {
  readTextFile,
  readJsonFile,
  todayCst,
} = require('../core/utils') as typeof import('../core/utils')
const {
  loadConfig,
  setThinkingEnabled,
} = require('../core/runtime-config') as typeof import('../core/runtime-config')
const {
  loadRuntimeSettings,
} = require('../behavior/runtime-settings') as typeof import('../behavior/runtime-settings')
const {
  loadSkills,
  loadSkillsContentCache,
} = require('../persona/skills/skills-loader') as typeof import('../persona/skills/skills-loader')
const {
  loadStickerCache,
} = require('../reply/reply') as typeof import('../reply/reply')
const {
  loadPersonaGroups,
  loadPersonaUsers,
} = require('../persona/persona') as typeof import('../persona/persona')
const {
  loadRepeatConfig,
} = require('../behavior/repeat') as typeof import('../behavior/repeat')
const {
  loadRandomVoiceRateCache,
} = require('../behavior/random-voice-rate') as typeof import('../behavior/random-voice-rate')
const {
  channelTodayCache,
  trimChannelRuntimeCaches,
  cleanupDailyStatsFiles,
  analyzeChannelSensitive,
} = require('../conversation') as typeof import('../conversation')
const {
  scheduleDailyStatsCleanup,
  scheduleReportSourceCleanup,
  scheduleImageStorageCleanup,
  scheduleDailyPrecomputePlanning,
  clearStartupSchedulers,
} = require('./startup-schedulers') as typeof import('./startup-schedulers')
const {
  clearChannelQueues,
} = require('./channel-task-queue') as typeof import('./channel-task-queue')
const {
  clearLocateSnapshots,
} = require('./locate-snapshot') as typeof import('./locate-snapshot')
const {
  clearRandomPendingState,
} = require('../behavior/random-state') as typeof import('../behavior/random-state')
const agentConfig = require('../agent/config') as typeof import('../agent/config')
const agentCron = require('../agent/cron') as typeof import('../agent/cron')
const {
  notifyCompletedTasks,
  createResourceResultSender,
} = require('../resource-workers/result-notifier') as typeof import('../resource-workers/result-notifier')
const {
  registerTaskCompletedCallback,
  unregisterTaskCompletedCallback,
  discardInterruptedResourceTaskState,
} = require('../resource-workers/task-store') as typeof import('../resource-workers/task-store')
const { discardInterruptedResourceGateState } = require('../resource-gate/gate') as typeof import('../resource-gate/gate')
const { discardResourceActivityLeases } = require('../resource-scheduler/resource-activity-lease') as typeof import('../resource-scheduler/resource-activity-lease')
const { clearPersistedResourceSnapshot } = require('../resource-scheduler/resource-snapshot') as typeof import('../resource-scheduler/resource-snapshot')
const { discardInterruptedMediaTasks } = require('../media/backpressure/media-queue') as typeof import('../media/backpressure/media-queue')
const {
  getTaskStatusDir,
} = require('../resource-workers/task-paths') as typeof import('../resource-workers/task-paths')
const {
  runSupervisorOnce,
  stopOwnedWorkerProcesses,
} = require('../resource-workers/worker-supervisor') as typeof import('../resource-workers/worker-supervisor')
const { collectProcessMetrics } = require('../resource-system/system-protection') as typeof import('../resource-system/system-protection')
const {
  readJsonFile: readResourceJsonFile,
  writeJsonAtomic,
} = require('../resource-common/files') as typeof import('../resource-common/files')

interface TodayCacheSnapshot {
  date?: string
  messages?: Array<{
    time: string
    ts: number
    user: string
    userId: string
    content: string
    messageId: string
    mentionUserIds: string[]
  }>
}

interface LifecycleBotLike {
  platform?: string
  status?: number
  selfId?: string
  userId?: string
  sendPrivateMessage?: (target: string, content: string) => Promise<unknown> | unknown
  sendMessage?: (target: string, content: unknown) => Promise<unknown> | unknown
  internal?: {
    getStatus?: () => Promise<{ online: boolean }>
    getLoginInfo?: () => Promise<{ user_id: number; nickname: string }>
    sendPrivateMsg?: (target: string, segments: unknown) => Promise<unknown> | unknown
    sendGroupMsg?: (target: string, segments: unknown[]) => Promise<unknown> | unknown
  }
}

interface LifecycleLoggerLike {
  info(message: string): void
  warn(message: string): void
}

interface LifecycleContext {
  bots?: LifecycleBotLike[]
  bot?: LifecycleBotLike | null
  on(event: 'ready' | 'dispose', handler: () => unknown): void
  on(event: 'bot-status-updated', handler: (bot: { platform?:string; selfId?:string; status?:number }) => void): void
  logger(name: string): LifecycleLoggerLike
}

interface PluginLifecycleOptions {
  configureAgentQueue?: (queueConfig: unknown) => void
  chat?: unknown
  retellAgentResult?: unknown
}

const RESULT_NOTIFIER_INTERVAL_MS = Math.max(5000, Math.min(120000, Number(process.env.RESOURCE_RESULT_NOTIFIER_INTERVAL_MS || 60000)))
const RESOURCE_SUPERVISOR_INTERVAL_MS = Math.max(10000, Math.min(300000, Number(process.env.RESOURCE_WORKER_SUPERVISOR_INTERVAL_MS || 30000)))
const RESOURCE_HOST_SAMPLE_INTERVAL_MS = Math.max(30000, Math.min(10 * 60 * 1000, Number(process.env.RESOURCE_HOST_SAMPLE_INTERVAL_MS || 30000)))
// fs.watch 去抖：worker 子进程写入 done 文件触发多次事件，合并到一次结果通知。
const DONE_WATCH_DEBOUNCE_MS = Math.max(50, Math.min(5000, Number(process.env.RESOURCE_DONE_WATCH_DEBOUNCE_MS || 300)))
const LINUX_BOOT_ID_FILE = '/proc/sys/kernel/random/boot_id'
const STARTUP_RECOVERY_STATE_FILE = path.join(DATA_DIR, 'startup-recovery-state.json')

interface StartupRecoveryState {
  pid: number
  bootId: string
  startedAt: string
}

interface FsWatcherLike {
  close(): void
  on?(event: 'error', handler: (error: unknown) => void): void
}

function resolveLifecycleBot(ctx: LifecycleContext): LifecycleBotLike | null {
  const bot = Array.isArray(ctx.bots) ? ctx.bots[0] : ctx.bot
  return bot || null
}

function isResourceWorkerSupervisorEnabled(): boolean {
  const raw = String(process.env.RESOURCE_WORKER_SUPERVISOR_ENABLED || '1').trim().toLowerCase()
  return !['0', 'false', 'off', 'no'].includes(raw)
}

// 恢复已持久化的历史，并从恢复时刻开启与运行期回读一致的节流窗口。
function restoreTodayCacheEntry(key: string, data: TodayCacheSnapshot | null | undefined): void {
  if (!data || !Array.isArray(data.messages) || data.messages.length <= 0) return
  const restoredAt = Date.now()
  const cutoff = restoredAt - 5 * 24 * 60 * 60 * 1000
  const kept = data.messages.filter(m => m.ts >= cutoff).slice(-5000)
  if (kept.length <= 0) return
  channelTodayCache.set(key, { date: todayCst(), messages: kept, pendingMessageCount: 0, updatedAt: restoredAt, lastDiskWrite: restoredAt })
}

function restoreTodayCache(): void {
  try {
    const files = fsSync.readdirSync(DATA_DIR).filter((f: string) => f.startsWith('today-cache-') && f.endsWith('.json'))
    for (const fileName of files) {
      try {
      const raw = fsSync.readFileSync(path.join(DATA_DIR, fileName), 'utf8')
      const data = JSON.parse(raw) as TodayCacheSnapshot
      if (data && Array.isArray(data.messages) && data.messages.length > 0) {
        const key = fileName.replace('today-cache-', '').replace('.json', '')
        restoreTodayCacheEntry(key, data)
      }
      } catch { /* non-critical: skip one unreadable today-cache file during best-effort startup restore */
      }
    }
  } catch { /* non-critical: missing data dir or cache listing failure only disables startup cache restore */
  }
}

// --- 启动恢复 --- //

// 读取本次 Linux 系统启动编号；非 Linux 环境返回空字符串。
function readLinuxBootId(): string {
  try {
    return String(fsSync.readFileSync(LINUX_BOOT_ID_FILE, 'utf8') || '').trim()
  } catch {
    return ''
  }
}

// 根据上次启动记录判断本次属于首次启动、服务器重启还是 Bot 进程重启。
function classifyStartupRecovery(previous: StartupRecoveryState | null, currentBootId: string): string {
  if (!previous) return 'first_start'
  if (previous.bootId && currentBootId && previous.bootId !== currentBootId) return 'server_restart'
  return 'bot_restart'
}

// 在 worker 启动前丢弃上一次进程中断的运行态，未开始任务保持原状。
function discardInterruptedRuntimeState(bootId = readLinuxBootId()): Record<string, unknown> {
  const reason = 'restart_discarded'
  const previous = readResourceJsonFile<StartupRecoveryState>(STARTUP_RECOVERY_STATE_FILE, null)
  const restartType = classifyStartupRecovery(previous, bootId)
  const gate = discardInterruptedResourceGateState(reason)
  const activityLeasesRemoved = discardResourceActivityLeases()
  const tasks = discardInterruptedResourceTaskState(reason)
  const media = discardInterruptedMediaTasks(reason)
  const schedulerSnapshotRemoved = clearPersistedResourceSnapshot()
  writeJsonAtomic(STARTUP_RECOVERY_STATE_FILE, {
    pid: process.pid,
    bootId,
    startedAt: new Date().toISOString(),
  } satisfies StartupRecoveryState)
  return {
    reason,
    restartType,
    bootIdAvailable: !!bootId,
    previousPid: previous?.pid || null,
    gate,
    activityLeasesRemoved,
    tasks,
    media,
    schedulerSnapshotRemoved,
  }
}

// --- 生命周期注册 --- //

function registerPluginLifecycle(ctx: LifecycleContext, options: PluginLifecycleOptions = {}): void {
  openGroupSceneWrites()
  const { configureAgentQueue, chat, retellAgentResult } = options
  const supervisorGeneration = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  let resultNotifierBusy = false
  let supervisorBusy = false

  const runResultNotifierOnce = async (): Promise<void> => {
    if (resultNotifierBusy) return
    const bot = resolveLifecycleBot(ctx)
    if (!bot) return
    resultNotifierBusy = true
    try {
      const logger = ctx.logger('dongxuelian-ai')
      await notifyCompletedTasks({
        limit: 50,
        sender: createResourceResultSender({ bot, logger, ctx, chat, retellAgentResult }),
      })
    } catch (error) {
      ctx.logger('dongxuelian-ai').warn(`result notifier failed: ${stringifyError(error)}`)
    } finally {
      resultNotifierBusy = false
    }
  }

  // 任务完成事件驱动回调 - 立刻触发结果通知（同进程；worker 子进程内的完成不会经此路径）
  const onTaskCompleted = (_taskId: string): void => {
    runResultNotifierOnce().catch(error => ctx.logger('dongxuelian-ai').warn(`event-driven result notifier failed: ${stringifyError(error)}`))
  }

  // 跨进程事件驱动：已完成与失败目录都触发主进程通知，旧失败仍由通知版本过滤。
  // 文件出现即触发结果通知。这是主路径（Linux 下走 inotify），轮询仅作纯兜底。
  const doneWatchers: FsWatcherLike[] = []
  let doneWatchDebounceTimer: ReturnType<typeof setTimeout> | null = null

  const scheduleWatchedNotify = (): void => {
    if (doneWatchDebounceTimer) return
    doneWatchDebounceTimer = setTimeout(() => {
      doneWatchDebounceTimer = null
      runResultNotifierOnce().catch(error => ctx.logger('dongxuelian-ai').warn(`watch-driven result notifier failed: ${stringifyError(error)}`))
    }, DONE_WATCH_DEBOUNCE_MS)
    if (doneWatchDebounceTimer.unref) doneWatchDebounceTimer.unref()
  }

  const startDoneWatcher = (): void => {
    if (doneWatchers.length) return
    for (const status of ['done', 'failed']) {
      try {
        const doneDir = getTaskStatusDir(status)
        fsSync.mkdirSync(doneDir, { recursive: true })
        const watcher: FsWatcherLike = fsSync.watch(doneDir, { persistent: false }, (_eventType: string, fileName: string | null) => {
          // 只关心 .json 任务文件的出现/改动，忽略其它噪声事件。
          if (fileName && !String(fileName).endsWith('.json')) return
          scheduleWatchedNotify()
        })
        watcher.on?.('error', (error: unknown) => {
          ctx.logger('dongxuelian-ai').warn(`${status} watcher error, falling back to polling: ${stringifyError(error)}`)
        })
        doneWatchers.push(watcher)
        ctx.logger('dongxuelian-ai').info(`${status} dir watcher started: ${doneDir}`)
      } catch (error) {
        ctx.logger('dongxuelian-ai').warn(`failed to start ${status} dir watcher, relying on polling fallback: ${stringifyError(error)}`)
      }
    }
  }

  const stopDoneWatcher = (): void => {
    if (doneWatchDebounceTimer) { clearTimeout(doneWatchDebounceTimer); doneWatchDebounceTimer = null }
    for (const watcher of doneWatchers.splice(0)) { try { watcher.close() } catch { /* watcher 已关闭 */ } }
  }

  const runResourceSupervisorOnce = async (): Promise<void> => {
    if (supervisorBusy || !isResourceWorkerSupervisorEnabled()) return
    supervisorBusy = true
    try {
      runSupervisorOnce({ start: true, once: true, generation: supervisorGeneration })
    } catch (error) {
      ctx.logger('dongxuelian-ai').warn(`resource worker supervisor failed: ${stringifyError(error)}`)
    } finally {
      supervisorBusy = false
    }
  }

  // --- 控制台只读在线证据 --- //
  let disposed = false
  let sampling = false
  /** 一个进程仅上报唯一 OneBot 的实时证据。无回执时保留未知，不依据监听端口判定上线。 */
  const sampleConnection = async (): Promise<void> => {
    if (sampling || disposed) return
    sampling = true
    try {
      const bots = ctx.bots?.filter(bot => bot.platform === 'onebot') || []
      const bot = bots.length === 1 ? bots[0] : undefined
      const status = bot?.status
      const selfId = bot?.selfId
      const adapter = status === 1 ? 'connected' : status === 0 ? 'offline' :
        status === 2 || status === 4 ? 'connecting' : 'unknown'
      let account = 'unknown'
      let nickname = ''
      if (adapter === 'connected' && bot?.internal?.getStatus && bot.internal.getLoginInfo) {
        try {
          const result = await bot.internal.getStatus()
          if (result.online === false) account = 'offline'
          if (result.online === true && selfId) {
            const login = await bot.internal.getLoginInfo()
            account = String(login.user_id) === selfId ? 'online' : 'mismatch'
            if (account === 'online' && typeof login.nickname === 'string') {
              // 保留组合表情，去掉控制字符、换行和会改变界面文字方向的标记。
              nickname = login.nickname.replace(/[\p{Cc}\u2028-\u202e\u2066-\u2069]/gu, ' ').trim()
            }
          }
        } catch { /* 账号证据缺失不影响适配器状态 */ }
      }
      if (disposed || bot?.status !== status || bot?.selfId !== selfId) return
      const file = path.join(DATA_DIR, 'bot-connection.json')
      const at = Date.now()
      // 以本次采样时间和完整账号生成校验值，换号时即使尾号相同也能识别，不写入明文 QQ。
      const accountHash = account === 'online' ? createHash('sha256').update(at + ':' + selfId).digest('hex') : undefined
      const row = { at, pid: process.pid, adapter, account, startedAt: at - Math.round(process.uptime()*1000),
        masked: selfId ? '••••' + selfId.slice(-3) : '', accountHash, nickname: nickname || undefined }
      fsSync.writeFileSync(file + '.' + process.pid, JSON.stringify(row), { mode: 0o600 })
      fsSync.renameSync(file + '.' + process.pid, file)
    } catch { /* 只读观测无法落盘时由控制台按过期处理 */ }
    finally { sampling = false }
  }
  const connectionTimer = setInterval(sampleConnection, 30000)
  connectionTimer.unref?.()
  const disconnecting = new WeakSet<object>()
  ctx.on('bot-status-updated', bot => {
    if (bot.platform !== 'onebot') return
    void sampleConnection()
    // Satori 的主动停止依次发送 DISCONNECT、OFFLINE，不能当作意外掉线。
    if (bot.status === 3) { disconnecting.add(bot); return }
    const stopped = disconnecting.delete(bot)
    if (bot.status === 0) recordRuntime(stopped ? 'protocol.stopped' : 'protocol.offline','onebot',bot.selfId)
    else if (bot.status === 1) recordRuntime('protocol.online','onebot',bot.selfId)
    else if (bot.status === 2 || bot.status === 4) recordRuntime('protocol.connecting','onebot',bot.selfId)
  })

  ctx.on('ready', async () => {
    void sampleConnection()
    const recovery = discardInterruptedRuntimeState()
    const gate = recovery.gate as { lockRemoved?: boolean, ticketsRemoved?: number }
    const tasks = recovery.tasks as { cancelled?: number, workerStateFilesRemoved?: number, supervisorStateFilesRemoved?: number }
    const media = recovery.media as { discarded?: number, invalidFilesRemoved?: number, failed?: number }
    ctx.logger('dongxuelian-ai').info(
      `startup recovery: reason=${String(recovery.reason || '')}, type=${String(recovery.restartType || '')}, bootId=${recovery.bootIdAvailable ? 'available' : 'unavailable'}, tasks=${tasks.cancelled || 0}, media=${media.discarded || 0}, mediaInvalid=${media.invalidFilesRemoved || 0}, mediaFailed=${media.failed || 0}, lock=${gate.lockRemoved ? 1 : 0}, tickets=${gate.ticketsRemoved || 0}, activityLeases=${Number(recovery.activityLeasesRemoved || 0)}, workerStates=${tasks.workerStateFilesRemoved || 0}, supervisorStates=${tasks.supervisorStateFilesRemoved || 0}, snapshot=${recovery.schedulerSnapshotRemoved ? 1 : 0}`,
    )
    await loadRuntimeSettings(true)
    await loadConfig(true)
    await loadSkills()
    await loadSkillsContentCache()
    setThinkingEnabled((await readTextFile(THINKING_MODE_FILE).catch(() => '')).trim() === 'on')
    loadStickerCache()
    loadPersonaGroups()
    loadRepeatConfig()
    loadPersonaUsers()
    await loadRandomVoiceRateCache()
    restoreTodayCache()
    trimChannelRuntimeCaches()
    cleanupDailyStatsFiles().catch(error => ctx.logger('dongxuelian-ai').warn(`daily stats cleanup failed: ${stringifyError(error)}`))
    scheduleDailyStatsCleanup(ctx)
    scheduleReportSourceCleanup(ctx)
    scheduleImageStorageCleanup(ctx)
    scheduleDailyPrecomputePlanning(ctx)
    try {
      const config = agentConfig.getAgentConfig()
      if (typeof configureAgentQueue === 'function') configureAgentQueue(config.queue || {})
      const bot = resolveLifecycleBot(ctx)
      const count = await agentCron.startCronScheduler({ bot })
      if (config.cron?.enabled) ctx.logger('dongxuelian-ai').info(`agent cron scheduler restored ${count} task(s)`)
    } catch (error) {
      ctx.logger('dongxuelian-ai').warn(`agent cron scheduler restore failed: ${stringifyError(error)}`)
    }
    await runResourceSupervisorOnce()
    collectProcessMetrics({ sampler: 'koishi-main', supervisorGeneration })
    await runResultNotifierOnce()
    registerTaskCompletedCallback(onTaskCompleted)
    startDoneWatcher()
    recordRuntime('service.ready','bot')
    ctx.logger('dongxuelian-ai').info(`dongxuelian-ai ${PLUGIN_VERSION} loaded`)
  })

  const sensitiveTimer = setInterval(async () => {
    try {
      const enabled = await readJsonFile(POLITICAL_DETECT_FILE, [])
      if (Array.isArray(enabled)) {
        for (const channelKey of enabled) {
          analyzeChannelSensitive(channelKey).catch(error => ctx.logger('dongxuelian-ai').warn(`sensitive scan failed: ${stringifyError(error)}`))
        }
      }
    } catch (error) {
      ctx.logger('dongxuelian-ai').warn(`sensitive scan scheduler failed: ${stringifyError(error)}`)
    }
  }, 1800000)

  const resultNotifierTimer = setInterval(() => {
    runResultNotifierOnce().catch(error => ctx.logger('dongxuelian-ai').warn(`result notifier tick failed: ${stringifyError(error)}`))
  }, RESULT_NOTIFIER_INTERVAL_MS)
  if (resultNotifierTimer.unref) resultNotifierTimer.unref()

  const supervisorTimer = setInterval(() => {
    runResourceSupervisorOnce().catch(error => ctx.logger('dongxuelian-ai').warn(`resource supervisor tick failed: ${stringifyError(error)}`))
  }, RESOURCE_SUPERVISOR_INTERVAL_MS)
  if (supervisorTimer.unref) supervisorTimer.unref()

  const hostSampleTimer = setInterval(() => {
    collectProcessMetrics({ sampler: 'koishi-main', supervisorGeneration })
  }, RESOURCE_HOST_SAMPLE_INTERVAL_MS)
  if (hostSampleTimer.unref) hostSampleTimer.unref()

  ctx.on('dispose', async () => {
    disposed = true
    clearInterval(connectionTimer)
    unregisterTaskCompletedCallback(onTaskCompleted)
    stopDoneWatcher()
    clearInterval(sensitiveTimer)
    clearInterval(resultNotifierTimer)
    clearInterval(supervisorTimer)
    clearInterval(hostSampleTimer)
    try { agentCron.stopCronScheduler() } catch (error) { ctx.logger('dongxuelian-ai').warn(`agent cron scheduler stop failed: ${stringifyError(error)}`) }
    clearTopicSwitchLocks()
    await Promise.all([cancelChatTurnStages(), clearChannelQueues(), closeGroupSceneWrites()])
    clearLocateSnapshots()
    clearRandomPendingState()
    clearStartupSchedulers()
    recordRuntime('service.disposed','bot')
    try {
      await stopOwnedWorkerProcesses()
    } catch (error) {
      ctx.logger('dongxuelian-ai').warn(`resource worker dispose failed: ${stringifyError(error)}`)
    }
  })
}

export = {
  LINUX_BOOT_ID_FILE,
  STARTUP_RECOVERY_STATE_FILE,
  restoreTodayCacheEntry,
  restoreTodayCache,
  readLinuxBootId,
  classifyStartupRecovery,
  discardInterruptedRuntimeState,
  registerPluginLifecycle,
}
