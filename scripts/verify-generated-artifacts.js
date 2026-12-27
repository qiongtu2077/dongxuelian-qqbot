'use strict'

const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')
const ts = require('typescript')

const ROOT = path.resolve(__dirname, '..')
const GENERATED_ROOTS = [
  'packages/agent-console/dist',
  'packages/koishi-plugin-daily-report/lib',
  'packages/koishi-plugin-dashboard/lib',
  'packages/koishi-plugin-dashboard/frontend/dist',
  'packages/koishi-plugin-defense/lib',
  'packages/koishi-plugin-dongxuelian-ai/lib',
  'packages/koishi-plugin-dongxuelian-help/lib',
  'packages/koishi-plugin-dongxuelian-poke/lib',
  'packages/koishi-plugin-group-leave-notice/lib',
  'packages/koishi-plugin-group-name-at/lib',
  'packages/koishi-plugin-local-video-sender/lib',
  'packages/koishi-plugin-pet-bridge/lib',
]

// --- 产物清单 --- //

/** Collects files below one generated output root in stable path order. */
function collectFiles(directory, files = []) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = path.join(directory, entry.name)
    if (entry.isDirectory()) collectFiles(file, files)
    else if (entry.isFile()) files.push(file)
  }
  return files
}

// 按项目实际编译配置核对输出，防止已删除模块的 JS 和声明文件残留在发布目录。
function collectPluginFiles(lib) {
  const configPath = path.resolve(lib, '..', 'tsconfig.json')
  // 配置无法解析时直接中止，避免把已有产物误判为残留。
  function failConfig(error) {
    throw new Error(configPath + '\n' + ts.flattenDiagnosticMessageText(error.messageText, '\n'))
  }
  const project = ts.getParsedCommandLineOfConfigFile(configPath, undefined, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: failConfig,
  })
  if (project.errors.length) failConfig(project.errors[0])
  const expected = new Set()
  for (const input of project.fileNames) {
    for (const file of ts.getOutputFileNames(project, input, !ts.sys.useCaseSensitiveFileNames)) {
      expected.add(path.resolve(file))
    }
  }
  const files = new Set(collectFiles(lib))
  const stale = [...files].filter(file => /\.(?:js|d\.ts)$/.test(file) && !expected.has(file))
  if (stale.length) throw new Error('发现没有对应源码的编译产物\n' + stale.map(file => path.relative(ROOT, file)).join('\n'))
  // Dashboard 的 index 和 standalone 在包根目录，同样需要纳入构建前后比对。
  for (const file of expected) if (fs.existsSync(file)) files.add(file)
  return files
}

/** Hashes all generated roots into a repository-relative manifest. */
function snapshotGeneratedRoots() {
  const snapshot = new Map()
  for (const relativeRoot of GENERATED_ROOTS) {
    const absoluteRoot = path.join(ROOT, relativeRoot)
    if (!fs.existsSync(absoluteRoot)) throw new Error(`缺少生成物目录：${relativeRoot}`)
    const files = relativeRoot.endsWith('/lib') ? collectPluginFiles(absoluteRoot) : collectFiles(absoluteRoot)
    for (const file of files) {
      const relativeFile = path.relative(ROOT, file).replace(/\\/g, '/')
      const hash = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
      snapshot.set(relativeFile, hash)
    }
  }
  return snapshot
}

// --- 重建与差异检查 --- //

/** Runs every declared production build and preserves its console output. */
function runAllBuilds() {
  const npmCli = process.env.npm_execpath
  const executable = npmCli ? process.execPath : (process.platform === 'win32' ? 'npm.cmd' : 'npm')
  const args = npmCli ? [npmCli, 'run', 'build:all'] : ['run', 'build:all']
  const result = spawnSync(executable, args, {
    cwd: ROOT,
    stdio: 'inherit',
    shell: !npmCli && process.platform === 'win32',
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`全量构建失败，退出码 ${result.status}`)
}

/** Compares two generated manifests and returns readable drift records. */
function compareSnapshots(before, after) {
  const drift = []
  const paths = [...new Set([...before.keys(), ...after.keys()])].sort()
  for (const file of paths) {
    if (!before.has(file)) drift.push(`新增 ${file}`)
    else if (!after.has(file)) drift.push(`删除 ${file}`)
    else if (before.get(file) !== after.get(file)) drift.push(`变更 ${file}`)
  }
  return drift
}

/** Verifies checked-in build outputs already match a clean full rebuild. */
function main() {
  const before = snapshotGeneratedRoots()
  runAllBuilds()
  const drift = compareSnapshots(before, snapshotGeneratedRoots())
  if (drift.length > 0) {
    console.error('生成物与源码不一致；全量构建已刷新以下文件：')
    for (const item of drift.slice(0, 80)) console.error(`- ${item}`)
    if (drift.length > 80) console.error(`- 其余 ${drift.length - 80} 项省略`)
    process.exit(1)
  }
  console.log(`Generated artifact verification passed (${before.size} files)`)
}

if (require.main === module) main()
module.exports = { collectPluginFiles }
