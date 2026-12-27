'use strict'

const path = require('node:path')
const { spawnSync } = require('node:child_process')

// 子进程隔离真实 Koishi，避免场景套件的 fake Koishi 与全局状态影响真实重连验证。
async function run(t) {
  t.section('scenario: SL OneBot real transport recovery')
  const result = spawnSync(process.execPath, [path.join(__dirname, '..', 'sl-onebot-reconnect-test.js')], {
    encoding: 'utf8', timeout: 45000, maxBuffer: 1024 * 1024,
  })
  t.check('SL session rebuild recovers real transport and respects stop/dispose/protocol scope',
    result.status === 0 && result.stdout.includes('SL reconnect tests passed: 5; failed: 0'),
    // 即使没有异常堆栈，也保留退出码、终止信号和最后完成的真实传输阶段。
    [`status=${result.status} signal=${result.signal}`, result.error?.message, result.stdout, result.stderr].filter(Boolean).join('\n'))
}

module.exports = { run }
