/**
 * MODULE: provider 注册表与自定义 provider 解析。
 * 职责: 统一读取内置 provider、自定义 provider，以及按 provider 解析 baseURL/models/keyFile。
 * 边界: 只读 provider 定义与 key 文件，不缓存运行时主配置。
 */
const {
  PROVIDERS,
  DATA_DIR,
  CUSTOM_PROVIDERS_FILE,
  KEY_FILE,
  DEEPSEEK_KEY_FILE,
  DASHSCOPE_KEY_FILE,
  GLM_KEY_FILE,
  MIMORIUM_KEY_FILE,
} = require('./constants') as typeof import('./constants')
const fs = require('fs') as typeof import('fs')
const { readJsonFile, readJsonFileSync, readTextFile } = require('./utils') as typeof import('./utils')
const path = require('path') as typeof import('path')

interface ProviderModel {
  id: string
  name?: string
  vision?: boolean
  capabilities?: string[]
}

interface CustomProviderRecord {
  id: string
  name: string
  baseURL: string
  keyFile?: string
  models: ProviderModel[]
}

interface ResolvedProviderDefinition extends CustomProviderRecord {
  custom: boolean
}

type ProviderRegistryMap = Record<string, ResolvedProviderDefinition>

interface ResolveProviderKeyOptions {
  allowFallback?: boolean
}

const BUILTIN_PROVIDER_KEY_FILES: Record<string, string> = {
  default: KEY_FILE,
  opencode: KEY_FILE,
  deepseek: DEEPSEEK_KEY_FILE,
  dashscope: DASHSCOPE_KEY_FILE,
  glm: GLM_KEY_FILE,
  mimorium: MIMORIUM_KEY_FILE,
}
const MAX_PROVIDER_CONFIG_BYTES = 256 * 1024
const MAX_PROVIDER_KEY_BYTES = 64 * 1024

// --- 供应商与模型目录 --- //

// 旧模型名和带能力信息的模型记录都转为统一的目录项。
function normalizeProviderModel(model: unknown): ProviderModel | null {
  if (typeof model === 'string') {
    const id = String(model).trim()
    return id ? { id, name: id, vision: false } : null
  }
  if (!model || typeof model !== 'object') return null
  const candidate = model as { id?: unknown; name?: unknown; vision?: unknown; capabilities?: unknown }
  const id = String(candidate.id || '').trim()
  if (!id) return null
  const name = String(candidate.name || '').trim()
  return {
    id,
    name: name || id,
    vision: !!candidate.vision || (Array.isArray(candidate.capabilities) && candidate.capabilities.includes('vision')),
  }
}

// 校验必要字段并保留模型和 Key 文件的已有格式。
function normalizeCustomProvider(provider: unknown): CustomProviderRecord | null {
  if (!provider || typeof provider !== 'object') return null
  const candidate = provider as {
    id?: unknown
    name?: unknown
    baseURL?: unknown
    keyFile?: unknown
    models?: unknown
  }
  const id = String(candidate.id || '').trim()
  const name = String(candidate.name || '').trim()
  const baseURL = String(candidate.baseURL || '').trim().replace(/\/+$/, '')
  if (!id || !name || !baseURL) return null
  const models = Array.isArray(candidate.models)
    ? candidate.models.map(normalizeProviderModel).filter(model => model !== null)
    : []
  const keyFile = String(candidate.keyFile || '').trim()
  return {
    id,
    name,
    baseURL,
    keyFile: keyFile || undefined,
    models,
  }
}

// 保留有效供应商的原始顺序，避免同步和异步调用对同一份配置产生不同理解。
function normalizeCustomProviders(data: unknown): CustomProviderRecord[] {
  return Array.isArray(data) ? data.map(normalizeCustomProvider).filter(provider => provider !== null) : []
}

// 异步读取配置，沿用供应商文件独立的体积上限。
async function readCustomProviders(): Promise<CustomProviderRecord[]> {
  return normalizeCustomProviders(await readJsonFile(CUSTOM_PROVIDERS_FILE, [], { maxBytes: MAX_PROVIDER_CONFIG_BYTES }))
}

// 管理端配置事务在提交前需要同步回读。
function readCustomProvidersSync(): CustomProviderRecord[] {
  return normalizeCustomProviders(readJsonFileSync(CUSTOM_PROVIDERS_FILE, [], { maxBytes: MAX_PROVIDER_CONFIG_BYTES }))
}

// 内置目录先生成，随后按文件顺序叠加自定义供应商，同名时后者优先。
function mergeCustomProviders(merged: ProviderRegistryMap, customProviders: CustomProviderRecord[]): ProviderRegistryMap {
  for (const provider of customProviders) {
    merged[provider.id] = {
      id: provider.id,
      name: provider.name,
      baseURL: provider.baseURL,
      models: provider.models,
      keyFile: provider.keyFile,
      custom: true,
    }
  }
  return merged
}

// 构造异步调用所用的目录快照。
async function getMergedProviderMap(): Promise<ProviderRegistryMap> {
  return mergeCustomProviders(buildBuiltinProviderMap(), await readCustomProviders())
}

// 构造同步调用所用的目录快照。
function getMergedProviderMapSync(): ProviderRegistryMap {
  return mergeCustomProviders(buildBuiltinProviderMap(), readCustomProvidersSync())
}

// 复制内置供应商的公开元信息，不修改常量对象。
function buildBuiltinProviderMap(): ProviderRegistryMap {
  const merged: ProviderRegistryMap = {}
  for (const [id, provider] of Object.entries(PROVIDERS)) {
    merged[id] = {
      id,
      name: provider.name,
      baseURL: String(provider.baseURL || '').replace(/\/+$/, ''),
      models: Array.isArray(provider.models) ? provider.models.map(model => ({
        id: String(model.id || '').trim(),
        name: String(model.name || model.id || '').trim(),
        vision: !!model.vision,
      })) : [],
      keyFile: getBuiltinProviderKeyFile(id),
      custom: false,
    }
  }
  return merged
}

// --- 供应商与 Key 查询 --- //

// 没有专用 Key 文件的内置供应商继续使用默认文件。
function getBuiltinProviderKeyFile(providerId: string): string {
  return BUILTIN_PROVIDER_KEY_FILES[providerId] || BUILTIN_PROVIDER_KEY_FILES.default
}

// 相对文件名按共享数据目录解析。
function resolveProviderKeyFile(file: string): string {
  const value = String(file || '').trim()
  if (!value) return ''
  return path.isAbsolute(value) ? value : path.join(DATA_DIR, value)
}

// 根据规范化的标识异步查询供应商。
async function resolveProviderDefinition(providerId: string): Promise<ResolvedProviderDefinition | null> {
  const merged = await getMergedProviderMap()
  return merged[String(providerId || '').trim()] || null
}

// 同步查询配置事务刚写入的供应商。
function resolveProviderDefinitionSync(providerId: string): ResolvedProviderDefinition | null {
  const merged = getMergedProviderMapSync()
  return merged[String(providerId || '').trim()] || null
}

// Key 文件优先；仅在允许时使用后备值，清除请求头中不允许的换行。
function selectProviderKey(value: string, fallbackKey: string, options: ResolveProviderKeyOptions): string {
  const fallback = options.allowFallback === false ? '' : String(fallbackKey || '')
  return (value || fallback).replace(/[\r\n]+/g, '')
}

// 异步读取供应商的 Key，文件上限独立于普通文本配置。
async function resolveProviderApiKey(providerId: string, fallbackKey: string, options: ResolveProviderKeyOptions = {}): Promise<string> {
  const provider = await resolveProviderDefinition(providerId)
  const key = provider?.keyFile ? await readTextFile(resolveProviderKeyFile(provider.keyFile), { maxBytes: MAX_PROVIDER_KEY_BYTES }) : ''
  return selectProviderKey(key, fallbackKey, options)
}

// 同步调用与异步调用遵循相同的后备值策略。
function resolveProviderApiKeySync(providerId: string, fallbackKey: string, options: ResolveProviderKeyOptions = {}): string {
  const provider = resolveProviderDefinitionSync(providerId)
  const key = provider?.keyFile ? readTextFileDirectSync(resolveProviderKeyFile(provider.keyFile)) : ''
  return selectProviderKey(key, fallbackKey, options)
}

// 仅读取上限内的普通文件，不可读时由调用方决定是否使用后备值。
function readTextFileDirectSync(file: string): string {
  try {
    const stat = fs.statSync(file)
    if (!stat.isFile() || stat.size > MAX_PROVIDER_KEY_BYTES) return ''
    return String(fs.readFileSync(file, 'utf8') || '').trim()
  } catch {
    return ''
  }
}

export = {
  readCustomProviders,
  readCustomProvidersSync,
  getMergedProviderMap,
  getMergedProviderMapSync,
  resolveProviderDefinition,
  resolveProviderDefinitionSync,
  resolveProviderApiKey,
  resolveProviderApiKeySync,
  resolveProviderKeyFile,
  getBuiltinProviderKeyFile,
}
