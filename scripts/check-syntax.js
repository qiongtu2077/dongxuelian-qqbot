const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..')

const CHECK_DIRS = [
  'packages/koishi-plugin-dongxuelian-ai/lib',
  'packages/koishi-plugin-dashboard/lib',
  'packages/koishi-plugin-daily-report/lib',
  'local-deployer',
]

const CHECK_FILES = [
  'packages/koishi-plugin-dongxuelian-ai/lib/lifecycle/chat-turn-budget.js',
  'packages/koishi-plugin-dongxuelian-ai/lib/lifecycle/chat-turn-execution.js',
  'packages/koishi-plugin-dongxuelian-ai/lib/core/model-request-context.js',
  'packages/koishi-plugin-dongxuelian-ai/lib/message/forward-images.js',
  'packages/koishi-plugin-dongxuelian-ai/lib/core/model-thinking.js',
  'packages/koishi-plugin-dongxuelian-ai/lib/core/participation-policy.js',
  'packages/koishi-plugin-dongxuelian-ai/lib/lifecycle/participation-guard.js',
  'packages/koishi-plugin-dongxuelian-ai/lib/lifecycle/sl-onebot-reconnect.js',
  'packages/koishi-plugin-dongxuelian-ai/test/sl-onebot-reconnect-test.js',
  'packages/koishi-plugin-dashboard/lib/routes/participation.js',
  'packages/koishi-plugin-dashboard/lib/group-directory.js',
  'packages/koishi-plugin-dongxuelian-ai/lib/behavior/rare-provocation.js',
  'packages/koishi-plugin-dongxuelian-ai/lib/diagnostics/rare-voice-diagnostics.js',
  'packages/koishi-plugin-dongxuelian-ai/lib/core/image-content.js',
  ...['image-source', 'image-request', 'image-turn', 'image-random-demand', 'image-manifest', 'image-batch'].map(name => 'packages/koishi-plugin-dongxuelian-ai/lib/media/image/' + name + '.js'),
  ...['models', 'input', 'settings', 'repositories', 'client', 'page-screenshot', 'renderer', 'body-content', 'issue-renderer', 'pull-card', 'themes', 'runtime'].map(name => 'packages/koishi-plugin-dongxuelian-ai/lib/github-preview/' + name + '.js'),
  'packages/koishi-plugin-dongxuelian-ai/lib/diagnostics/model-connectivity.js',
  ...['config', 'context', 'privacy', 'query', 'result', 'retention', 'runtime', 'process-state', 'segments', 'send', 'storage', 'turn', 'types'].map(name => 'packages/koishi-plugin-dongxuelian-ai/lib/diagnostics/message-trace/' + name + '.js'),
  'packages/koishi-plugin-dashboard/lib/routes/message-trace.js',
  'packages/koishi-plugin-dashboard/lib/routes/trace-query.js',
  'packages/koishi-plugin-dashboard/lib/trace-language.js',
  ...['trace-signals','trace-incidents','trace-receipts','routes/trace-incidents'].map(name=>'packages/koishi-plugin-dashboard/lib/'+name+'.js'),
  'packages/koishi-plugin-dashboard/test/trace-samples.js',
  'packages/koishi-plugin-dashboard/test/trace-incidents-test.js',
  'packages/koishi-plugin-dashboard/test/trace-query-benchmark.js',
  'scripts/dashboard-log-smoke.js',
  'scripts/dashboard-mobile-smoke.js',
  ...['mobile-state','mobile-identity','mobile-legacy','mobile-transport','mobile-auth','mobile-listener','routes/mobile'].map(name=>'packages/koishi-plugin-dashboard/lib/'+name+'.js'),
  'packages/koishi-plugin-dashboard/test/mobile-auth-test.js',
  'packages/koishi-plugin-dashboard/test/mobile-migration-test.js',
  'packages/koishi-plugin-dashboard/test/android/mobile-probe.js',
  'packages/koishi-plugin-dashboard/lib/deploy-trace-protection.js',
  'packages/koishi-plugin-dashboard/test/message-trace-test.js',
  'packages/koishi-plugin-dongxuelian-ai/test/message-trace-storage-test.js',
  'packages/koishi-plugin-dongxuelian-ai/test/runtime-events-test.js',
  'packages/koishi-plugin-dongxuelian-ai/test/message-trace-benchmark.js',
  'packages/koishi-plugin-dongxuelian-ai/lib/core/request-diagnostics.js',
  'packages/koishi-plugin-dongxuelian-ai/lib/reply/model-quota.js',
  'packages/koishi-plugin-daily-report/lib/report-evidence.js',
  'packages/koishi-plugin-daily-report/lib/report-candidates.js',
  'packages/koishi-plugin-daily-report/lib/report-exchange.js',
  'packages/koishi-plugin-daily-report/lib/report-reading.js',
  'packages/koishi-plugin-daily-report/lib/report-topics.js',
  'packages/koishi-plugin-daily-report/lib/report-outputs.js',
  'packages/koishi-plugin-daily-report/lib/report-runner.js',
  'packages/koishi-plugin-daily-report/lib/report-model.js',
  'packages/koishi-plugin-daily-report/lib/report-storage.js',
  'packages/koishi-plugin-daily-report/lib/report-background-ledger.js',
  'packages/koishi-plugin-daily-report/lib/report-background.js',
  'packages/koishi-plugin-daily-report/lib/report-preanalysis.js',
  'packages/koishi-plugin-daily-report/lib/report-grounded-entry.js',
  'packages/koishi-plugin-daily-report/lib/report-snapshots.js',
  'packages/koishi-plugin-daily-report/lib/report-bindings.js',
  'packages/koishi-plugin-daily-report/lib/report-batch-catalog.js',
  'packages/koishi-plugin-daily-report/lib/report-classification-cache.js',
  'packages/koishi-plugin-daily-report/lib/report-cache-provenance.js',
  'packages/koishi-plugin-daily-report/lib/report-stage-bindings.js',
  'packages/koishi-plugin-daily-report/lib/report-stage-cache.js',
  'packages/koishi-plugin-daily-report/lib/report-request-pool.js',
  'packages/koishi-plugin-daily-report/lib/report-progress.js',
  'packages/agent-console/lib/index.js',
  'packages/koishi-plugin-dashboard/index.js',
  'packages/koishi-plugin-dashboard/standalone.js',
  'packages/koishi-plugin-defense/lib/index.js',
  'packages/koishi-plugin-dongxuelian-help/lib/index.js',
  'packages/koishi-plugin-dongxuelian-poke/lib/index.js',
  'packages/koishi-plugin-group-leave-notice/lib/index.js',
  'packages/koishi-plugin-group-name-at/lib/index.js',
  'packages/koishi-plugin-group-name-at/lib/storage.js',
  'packages/koishi-plugin-group-name-at/lib/scope-schema.js',
  'packages/koishi-plugin-local-video-sender/lib/index.js',
  'packages/koishi-plugin-local-video-sender/lib/video-format.js',
  'packages/koishi-plugin-local-video-sender/lib/video-download.js',
  'packages/koishi-plugin-local-video-sender/lib/jm-allowlist.js',
  'packages/koishi-plugin-local-video-sender/lib/jm-api-support.js',
  'packages/koishi-plugin-local-video-sender/lib/jm-api-client.js',
  'packages/koishi-plugin-local-video-sender/lib/jm-page-image.js',
  'packages/koishi-plugin-local-video-sender/lib/jm-pdf-writer.js',
  'packages/koishi-plugin-local-video-sender/lib/jm-extract.js',
  'packages/koishi-plugin-pet-bridge/lib/index.js',
  'packages/koishi-plugin-pet-bridge/lib/protocol.js',
  'scripts/agent-console-admin-smoke.js',
  'scripts/dashboard-click-smoke.js',
  'scripts/resource-cleanup.js',
  'scripts/qq-cache-cleaner-test.js',
  'scripts/sl-memory-trimmer-test.js',
  'scripts/cleanup-dashboard-releases.js',
  'scripts/cleanup-dashboard-releases-test.js',
  'scripts/verify-release-manifest.js',
  'scripts/skill-hub.js',
  'scripts/verify-ai-plugin-sync.js',
]

const MODULE_INPUT_CHECKS = []

const SKIP_DIRS = new Set(['.git', 'dist', 'node_modules'])

function normalizeRel(file) {
  return file.replace(/\\/g, '/')
}

function absolute(relPath) {
  return path.join(ROOT, relPath)
}

function listCheckFiles(dir) {
  const absDir = absolute(dir)
  const files = []
  if (!fs.existsSync(absDir)) return files
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue
    const rel = normalizeRel(path.join(dir, entry.name))
    if (entry.isDirectory()) {
      files.push(...listCheckFiles(rel))
    } else if (/\.(?:cjs|js)$/i.test(entry.name)) {
      files.push(rel)
    }
  }
  return files
}

function listMissingDirs() {
  return CHECK_DIRS.filter(dir => !fs.existsSync(absolute(dir)))
}

function uniqueSorted(values) {
  return [...new Set(values.map(normalizeRel))].sort()
}

function buildCheckTargets() {
  return {
    fileChecks: uniqueSorted([
      ...CHECK_FILES,
      ...CHECK_DIRS.flatMap(listCheckFiles),
    ]),
    moduleInputChecks: uniqueSorted(MODULE_INPUT_CHECKS),
    missingDirs: listMissingDirs(),
  }
}

function formatFailure(label, result) {
  const pieces = [`[syntax] ${label}`]
  if (result.error) pieces.push(result.error.message)
  if (result.stdout) pieces.push(result.stdout.trimEnd())
  if (result.stderr) pieces.push(result.stderr.trimEnd())
  return pieces.filter(Boolean).join('\n')
}

function runNodeCheck(relPath) {
  const abs = absolute(relPath)
  if (!fs.existsSync(abs)) {
    return { ok: false, message: `[syntax] missing file: ${relPath}` }
  }
  const result = spawnSync(process.execPath, ['-c', abs], {
    cwd: ROOT,
    encoding: 'utf8',
  })
  if (result.status === 0) return { ok: true }
  return { ok: false, message: formatFailure(`node -c ${relPath}`, result) }
}

function runModuleInputCheck(relPath) {
  const abs = absolute(relPath)
  if (!fs.existsSync(abs)) {
    return { ok: false, message: `[syntax] missing file: ${relPath}` }
  }
  const result = spawnSync(process.execPath, ['--check', '--input-type=module'], {
    cwd: ROOT,
    encoding: 'utf8',
    input: fs.readFileSync(abs, 'utf8'),
  })
  if (result.status === 0) return { ok: true }
  return { ok: false, message: formatFailure(`node --check --input-type=module < ${relPath}`, result) }
}

function runChecks() {
  const targets = buildCheckTargets()
  const failures = []

  for (const relPath of targets.missingDirs) {
    failures.push(`[syntax] missing directory: ${relPath}`)
  }
  for (const relPath of targets.fileChecks) {
    const result = runNodeCheck(relPath)
    if (!result.ok) failures.push(result.message)
  }
  for (const relPath of targets.moduleInputChecks) {
    const result = runModuleInputCheck(relPath)
    if (!result.ok) failures.push(result.message)
  }

  if (failures.length) {
    console.error(failures.join('\n\n'))
    return false
  }
  console.log(`[syntax] checked ${targets.fileChecks.length + targets.moduleInputChecks.length} files`)
  return true
}

if (require.main === module) {
  process.exit(runChecks() ? 0 : 1)
}

module.exports = {
  CHECK_DIRS,
  CHECK_FILES,
  MODULE_INPUT_CHECKS,
  buildCheckTargets,
  listMissingDirs,
  runChecks,
}
