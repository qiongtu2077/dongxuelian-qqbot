/**
 * MODULE: 数据模型定义。
 * 职责: 按日报引擎的正式输出结构构造内容，同时支持缺少审计信息的历史日报。
 */
import { GROUNDED_OUTPUT_VERSION } from './report-exchange'
import type { GroundedReportResult } from './report-runner'

interface ReportDisplayState {
  analysisVersion?: GroundedReportResult['analysisVersion']
  meta?: Pick<GroundedReportResult['meta'], 'analysisState'>
  audit?: Pick<GroundedReportResult['audit'], 'modules'>
}

const REPORT_EMPTY_STATES = Object.freeze({
  topics: '本期未形成可总结的实质话题。',
  quotes: '本期暂无适合展示的金句。',
  portraits: '本期发言不足以形成有据的群友画像。',
  review: '本期互动依据不足，暂不生成锐评。',
})

// --- 分析结果与展示状态 --- //

// 分析结果和构造函数共享正式日报元素类型，旧数据允许缺少统计元信息。
type Topic = GroundedReportResult['topics'][number]
type UserTitle = GroundedReportResult['userTitles'][number]
type GoldenQuote = GroundedReportResult['goldenQuotes'][number]
type ReportContent = Pick<GroundedReportResult, 'topics' | 'userTitles' | 'goldenQuotes' | 'qualityReview' | 'tokenUsage'>

interface AnalysisResult extends ReportDisplayState, ReportContent {
  meta?: GroundedReportResult['meta']
}

// 只有整体成功且模块明确不足的新链结果可展示空态，旧链、失败或未知状态不能冒充不足。
function getReportEmptyStates(analysis: ReportDisplayState): Partial<Record<keyof typeof REPORT_EMPTY_STATES, string>> {
  const result: Partial<Record<keyof typeof REPORT_EMPTY_STATES, string>> = {}
  if (analysis.analysisVersion !== GROUNDED_OUTPUT_VERSION || analysis.meta?.analysisState !== 'complete') return result
  for (const module of ['topics', 'quotes', 'portraits', 'review'] as const) {
    if (analysis.audit?.modules[module] === 'insufficient') result[module] = REPORT_EMPTY_STATES[module]
  }
  return result
}

// --- 结果构造 --- //

/**
 * 创建默认的分析结果
 */
function createDefaultAnalysisResult(): AnalysisResult {
  return {
    topics: [],
    userTitles: [],
    goldenQuotes: [],
    qualityReview: null,
    tokenUsage: {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
    },
  }
}

/**
 * 创建话题对象
 */
function createTopic(id: number, title: string, summary: string, participants: string[]): Topic {
  return { id, title, summary, participants }
}

/**
 * 创建用户称号对象
 */
function createUserTitle(name: string, userId: string, title: string, reason: string, mbti = ''): UserTitle {
  return { name, userId, title, reason, mbti }
}

/**
 * 创建金句对象
 */
function createGoldenQuote(content: string, sender: string, reason: string, userId = ''): GoldenQuote {
  return { content, sender, reason, userId }
}

export = {
  getReportEmptyStates,
  createDefaultAnalysisResult,
  createTopic,
  createUserTitle,
  createGoldenQuote,
}
