/**
 * MODULE: S1 任务预算定义。
 * 职责: 将业务入口提交的任务需求归一为资源预算。
 * 边界: 不读取系统状态，不做准入决策。
 */
const { RESOURCE_TASK_KIND } = require('../resource-common/resource-task-kinds') as typeof import('../resource-common/resource-task-kinds')

type KnownResourceTaskKind = typeof RESOURCE_TASK_KIND[keyof typeof RESOURCE_TASK_KIND]

interface TaskBudgetInput {
  taskId?: string
  kind?: string
  source?: string
  channelKey?: string
  userId?: string
  exclusive?: boolean
  priority?: number
  minMemMb?: number
  degradable?: boolean
  deferable?: boolean
  fallbacks?: string[]
  queueTimeoutMs?: number
  runTimeoutMs?: number
}

// --- 任务默认预算 --- //

type TaskBudget = Required<TaskBudgetInput>
type BudgetOptions = Pick<TaskBudget, 'priority' | 'minMemMb' | 'queueTimeoutMs' | 'runTimeoutMs'>
  & Partial<Pick<TaskBudget, 'exclusive' | 'degradable' | 'deferable' | 'fallbacks'>>

// 每种任务单独指定优先级、内存和两段时限，每次构建产生独立的降级列表。
function defaultBudget({
  priority, minMemMb, queueTimeoutMs, runTimeoutMs,
  exclusive = true, degradable = false, deferable = true, fallbacks = [],
}: BudgetOptions) {
  return { exclusive, priority, minMemMb, degradable, deferable, fallbacks, queueTimeoutMs, runTimeoutMs }
}

// 对所有已登记的任务做编译期完整性检查，未知任务仍使用归一化时的默认值。
const DEFAULT_BUDGETS: Record<string, Partial<TaskBudget>> = {
  // 日报与预分析
  [RESOURCE_TASK_KIND.DAILY_REPORT_PREANALYSIS]: defaultBudget({ priority: 99, minMemMb: 400, queueTimeoutMs: 90000, runTimeoutMs: 90000 }),
  [RESOURCE_TASK_KIND.DAILY_REPORT]: defaultBudget({
    priority: 20, minMemMb: 400, queueTimeoutMs: 600000, runTimeoutMs: 1800000,
    degradable: true, fallbacks: ['daily_report_text'],
  }),
  [RESOURCE_TASK_KIND.DAILY_REPORT_RENDER]: defaultBudget({
    priority: 20, minMemMb: 600, queueTimeoutMs: 600000, runTimeoutMs: 600000,
    degradable: true, fallbacks: ['daily_report_text'],
  }),
  [RESOURCE_TASK_KIND.DAILY_SUMMARY]: defaultBudget({ priority: 70, minMemMb: 300, queueTimeoutMs: 300000, runTimeoutMs: 120000, exclusive: false }),

  // Agent 与后台分析
  [RESOURCE_TASK_KIND.AGENT_TASK]: defaultBudget({ priority: 40, minMemMb: 400, queueTimeoutMs: 600000, runTimeoutMs: 600000 }),
  [RESOURCE_TASK_KIND.DASHBOARD_AGENT]: defaultBudget({ priority: 45, minMemMb: 300, queueTimeoutMs: 600000, runTimeoutMs: 600000 }),
  [RESOURCE_TASK_KIND.AGENT_MEMORY]: defaultBudget({ priority: 95, minMemMb: 300, queueTimeoutMs: 120000, runTimeoutMs: 120000 }),
  [RESOURCE_TASK_KIND.AGENT_MEMORY_COMPACTION]: defaultBudget({ priority: 96, minMemMb: 300, queueTimeoutMs: 180000, runTimeoutMs: 180000 }),
  [RESOURCE_TASK_KIND.CONVERSATION_SUMMARY]: defaultBudget({ priority: 98, minMemMb: 300, queueTimeoutMs: 120000, runTimeoutMs: 120000 }),
  [RESOURCE_TASK_KIND.SENSITIVE_CACHE_ANALYSIS]: defaultBudget({ priority: 60, minMemMb: 400, queueTimeoutMs: 120000, runTimeoutMs: 120000 }),
  [RESOURCE_TASK_KIND.EMOTION_RENDER]: defaultBudget({
    priority: 55, minMemMb: 400, queueTimeoutMs: 300000, runTimeoutMs: 180000,
    degradable: true, fallbacks: ['emotion_text'],
  }),
  [RESOURCE_TASK_KIND.BROWSER_ACTION]: defaultBudget({ priority: 50, minMemMb: 500, queueTimeoutMs: 300000, runTimeoutMs: 300000 }),

  // 直接执行的任务
  [RESOURCE_TASK_KIND.VOICE_TTS_GENERATION]: defaultBudget({ priority: 65, minMemMb: 400, queueTimeoutMs: 5000, runTimeoutMs: 60000, deferable: false }),
  [RESOURCE_TASK_KIND.DIAGNOSTIC_PROBE]: defaultBudget({ priority: 30, minMemMb: 300, queueTimeoutMs: 5000, runTimeoutMs: 120000, deferable: false }),
  [RESOURCE_TASK_KIND.MCP_LOCAL_CHECK]: defaultBudget({ priority: 35, minMemMb: 600, queueTimeoutMs: 5000, runTimeoutMs: 120000, deferable: false }),
  [RESOURCE_TASK_KIND.EXTERNAL_VIDEO_DOWNLOAD]: defaultBudget({ priority: 75, minMemMb: 300, queueTimeoutMs: 5000, runTimeoutMs: 900000, deferable: false }),
  [RESOURCE_TASK_KIND.PET_BRIDGE_CHAT]: defaultBudget({ priority: 70, minMemMb: 600, queueTimeoutMs: 5000, runTimeoutMs: 120000, deferable: false }),

  // 媒体队列
  [RESOURCE_TASK_KIND.MEDIA_IMAGE_CACHE]: defaultBudget({ priority: 95, minMemMb: 300, queueTimeoutMs: 300000, runTimeoutMs: 30000, exclusive: false }),
  [RESOURCE_TASK_KIND.MEDIA_IMAGE_ANALYSIS]: defaultBudget({ priority: 80, minMemMb: 400, queueTimeoutMs: 300000, runTimeoutMs: 180000, exclusive: false }),
  [RESOURCE_TASK_KIND.MEDIA_FILE_ANALYSIS]: defaultBudget({ priority: 85, minMemMb: 400, queueTimeoutMs: 300000, runTimeoutMs: 180000, exclusive: false }),
  [RESOURCE_TASK_KIND.MEDIA_VOICE_TRANSCRIPTION]: defaultBudget({ priority: 88, minMemMb: 400, queueTimeoutMs: 300000, runTimeoutMs: 180000, exclusive: false }),

  // 聊天和状态查询
  [RESOURCE_TASK_KIND.NORMAL_CHAT]: defaultBudget({
    priority: 90, minMemMb: 300, queueTimeoutMs: 0, runTimeoutMs: 60000,
    exclusive: false, deferable: false,
  }),
  [RESOURCE_TASK_KIND.STATUS_QUERY]: defaultBudget({
    priority: 1, minMemMb: 0, queueTimeoutMs: 0, runTimeoutMs: 10000,
    exclusive: false, deferable: false,
  }),
} satisfies Record<KnownResourceTaskKind, ReturnType<typeof defaultBudget>>

// --- 调用方覆盖与归一化 --- //

// 解析有限数字，缺省或非法时返回 fallback。
function finiteNumber(value: unknown, fallback: number): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

// 归一任务预算，所有入口都应先调用这个函数。
function normalizeTaskBudget(input: TaskBudgetInput): TaskBudget {
  const kind = String(input.kind || 'unknown')
  const defaults = DEFAULT_BUDGETS[kind] || {}
  return {
    taskId: String(input.taskId || ''),
    kind,
    source: String(input.source || defaults.source || 'unknown'),
    channelKey: String(input.channelKey || ''),
    userId: String(input.userId || ''),
    exclusive: input.exclusive === undefined ? defaults.exclusive !== false : !!input.exclusive,
    priority: finiteNumber(input.priority, finiteNumber(defaults.priority, 50)),
    minMemMb: finiteNumber(input.minMemMb, finiteNumber(defaults.minMemMb, 600)),
    degradable: input.degradable === undefined ? !!defaults.degradable : !!input.degradable,
    deferable: input.deferable === undefined ? !!defaults.deferable : !!input.deferable,
    fallbacks: Array.isArray(input.fallbacks) ? input.fallbacks.map(String) : Array.isArray(defaults.fallbacks) ? defaults.fallbacks.map(String) : [],
    queueTimeoutMs: finiteNumber(input.queueTimeoutMs, finiteNumber(defaults.queueTimeoutMs, 300000)),
    runTimeoutMs: finiteNumber(input.runTimeoutMs, finiteNumber(defaults.runTimeoutMs, 300000)),
  }
}

export = {
  DEFAULT_BUDGETS,
  normalizeTaskBudget,
}
