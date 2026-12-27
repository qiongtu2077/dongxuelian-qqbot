'use strict'

const assert = require('assert')
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..', '..', '..')
const management = require('../lib/public/management-runtime')
const CALLER_SOURCE_DIRS = [
  path.join(ROOT, 'packages', 'koishi-plugin-dashboard', 'src'),
  path.join(ROOT, 'packages', 'koishi-plugin-daily-report', 'src'),
]
const PRIVATE_AI_PATH_RE = /koishi-plugin-dongxuelian-ai[\\/]lib[\\/](?!public[\\/])/g

// 递归列出受检调用方中的 TypeScript 源码文件。
function listTypeScriptFiles(dir) {
  const files = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const target = path.join(dir, entry.name)
    if (entry.isDirectory()) files.push(...listTypeScriptFiles(target))
    else if (/\.(?:ts|tsx|vue)$/i.test(entry.name)) files.push(target)
  }
  return files
}

// 将绝对路径转换成仓库相对路径，便于失败信息直接定位。
function relative(file) {
  return path.relative(ROOT, file).replace(/\\/g, '/')
}

// 验证公共运行时的标识清单、惰性加载与非法输入拒绝行为。
function testPublicRuntimeContract() {
  const ids = management.listManagementModules()
  assert.ok(ids.length >= 40, 'public management module registry is incomplete')
  assert.strictEqual(new Set(ids).size, ids.length, 'public management module ids must be unique')
  assert.strictEqual(typeof management.loadManagementModule('core.frontmatter').parseFrontmatterDocument, 'function')
  assert.strictEqual(typeof management.loadManagementModule('agent.pathGuard').getAgentPathAllowedRoots, 'function')
  assert.strictEqual(typeof management.loadManagementModule('resource.files').readRecentJsonlEvents, 'function')
  assert.strictEqual(typeof management.loadManagementModule('media.personaDiagnostics').scanPersonaDocuments, 'function')
  assert.strictEqual(typeof management.loadManagementModule('daily.summaryMerge').mergeDailyFinalInput, 'function')
  assert.strictEqual(typeof management.loadManagementModule('daily.reportPeriod').resolveReportPeriod, 'function')
  assert.strictEqual(typeof management.loadManagementModule('daily.reportRecords').readReportRecords, 'function')
  assert.strictEqual(typeof management.loadManagementModule('daily.reportAnalysis').createReportAnalysisDiagnostics, 'function')
  assert.strictEqual(typeof management.loadManagementModule('core.api').freezeChatRoute, 'function')
  assert.strictEqual(typeof management.loadManagementModule('core.participationPolicy').readParticipationPolicy, 'function')
  assert.strictEqual(typeof management.loadManagementModule('diagnostics.messageTraceConfig').readMessageTraceConfig, 'function')
  assert.strictEqual(typeof management.loadManagementModule('diagnostics.runtimeEvents').readRuntimeEvents, 'function')
  assert.strictEqual(typeof management.loadManagementModule('diagnostics.messageTrace').queryMessageTraces, 'function')
  assert.strictEqual(typeof management.loadManagementModule('diagnostics.messageTrace').queryTraceOverview, 'function')
  assert.throws(() => management.loadManagementModule('core/private-file'), /unknown management module/)
}

// 验证两种读取方式使用相同的供应商优先顺序、模型格式和文件上限。
async function testProviderRegistry(dir) {
  const registry = management.loadManagementModule('core.providerRegistry')
  const { CUSTOM_PROVIDERS_FILE } = management.loadManagementModule('core.constants')
  assert.strictEqual(path.dirname(CUSTOM_PROVIDERS_FILE), dir)
  const provider = { id: 'custom-test', name: '测试', baseURL: 'https://provider.test/v1//', keyFile: 'sample-key.txt',
    models: ['text', null, { id: 'visual', capabilities: ['vision'] }] }
  fs.writeFileSync(CUSTOM_PROVIDERS_FILE, JSON.stringify([null, {}, provider]))
  const merged = await registry.getMergedProviderMap()
  assert.deepStrictEqual(merged, registry.getMergedProviderMapSync())
  assert.strictEqual(merged['custom-test'].baseURL, 'https://provider.test/v1')
  assert.strictEqual(merged['custom-test'].custom, true)
  assert.deepStrictEqual(merged['custom-test'].models, [
    { id: 'text', name: 'text', vision: false }, { id: 'visual', name: 'visual', vision: true },
  ])
  assert.strictEqual(merged.deepseek.custom, false)
  const keyFile = path.join(dir, provider.keyFile)
  for (const read of [registry.resolveProviderApiKey, registry.resolveProviderApiKeySync]) {
    fs.writeFileSync(keyFile, ' example\r\nvalue ')
    assert.strictEqual(await read(provider.id, 'fallback'), 'examplevalue')
    fs.writeFileSync(keyFile, 'x'.repeat(64 * 1024 + 1))
    assert.strictEqual(await read(provider.id, 'fall\nback'), 'fallback')
    assert.strictEqual(await read(provider.id, 'fallback', { allowFallback: false }), '')
  }
  for (const raw of ['{', JSON.stringify([provider]) + ' '.repeat(256 * 1024)]) {
    fs.writeFileSync(CUSTOM_PROVIDERS_FILE, raw)
    assert.deepStrictEqual(await registry.readCustomProviders(), [])
    assert.deepStrictEqual(registry.readCustomProvidersSync(), [])
  }
}

// 验证头、中、尾三个区间的边界和大量短行的尾部读取。
function testJsonlWindows() {
  const { readJsonlWindow, readRecentJsonlEvents } = management.loadManagementModule('resource.files')
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'lian-jsonl-'))
  const file = path.join(dir, 'events-1.jsonl')
  try {
    const data = 'first\r\n第二行\r\nlast'
    const size = Buffer.byteLength(data)
    fs.writeFileSync(file, data)
    assert.deepStrictEqual(readJsonlWindow(file, size, 0, size), ['first', '第二行', 'last'])
    assert.deepStrictEqual(readJsonlWindow(file, size, 0, size - 1), ['first', '第二行'])
    assert.deepStrictEqual(readJsonlWindow(file, size, 2, size - 3), ['第二行'])
    assert.deepStrictEqual(readJsonlWindow(file, size, 2, size), ['第二行', 'last'])
    fs.writeFileSync(file, '0\n'.repeat(160000) + '1\n2\n')
    assert.deepStrictEqual(readRecentJsonlEvents(dir, 'events-', 2), [1, 2])
    fs.unlinkSync(file)
    assert.deepStrictEqual(readJsonlWindow(file, size, 0, size), [])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

// 禁止 Dashboard 和日报重新引用 AI 插件的非公开 lib 深路径。
function testNoPrivateAiDeepImports() {
  const failures = []
  for (const dir of CALLER_SOURCE_DIRS) {
    for (const file of listTypeScriptFiles(dir)) {
      const source = fs.readFileSync(file, 'utf8')
      PRIVATE_AI_PATH_RE.lastIndex = 0
      if (PRIVATE_AI_PATH_RE.test(source) || /\bAI_LIB\b/.test(source)) failures.push(relative(file))
    }
  }
  assert.deepStrictEqual(failures, [], `private AI deep imports found: ${failures.join(', ')}`)
}

// 执行公共边界结构回归并输出稳定摘要。
async function main() {
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'lian-management-'))
  const previous = process.env.DONGXUELIAN_AI_DATA_DIR
  process.env.DONGXUELIAN_AI_DATA_DIR = dir
  try {
    testPublicRuntimeContract()
    await testProviderRegistry(dir)
    testJsonlWindows()
    testNoPrivateAiDeepImports()
    console.log('public management runtime tests passed')
  } finally {
    if (previous === undefined) delete process.env.DONGXUELIAN_AI_DATA_DIR
    else process.env.DONGXUELIAN_AI_DATA_DIR = previous
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
