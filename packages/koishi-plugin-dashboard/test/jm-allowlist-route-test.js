'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const vm = require('node:vm')
const { createRequire } = require('node:module')
const { executeConfigTransaction } = require('../lib/config-transaction')

// 加载真实路由和配置事务，仅隔离数据目录、管理员鉴权和 HTTP 外壳。
function loadRoutes(dataDir, state) {
  const filename = path.join(__dirname, '../lib/routes/jm-allowlist.js')
  const nativeRequire = createRequire(filename)
  const result = { exports: {} }
  const overrides = {
    '../paths': { DATA_DIR: dataDir },
    '../auth': { requireAdmin: (req, res) => {
      if (state.authorized) return true
      res.end({ status: 403 })
      return false
    } },
    '../utils': {
      getErrorMessage: error => error.message,
      collectBody: (req, res, callback) => callback(req.body),
      json: (res, data, status = 200) => res.end({ data, status }),
    },
    '../config-transaction': { executeConfigTransaction: options => executeConfigTransaction({
      ...options,
      hooks: { beforeStage(stage) {
        if (stage === 'replacing' && state.fail) throw new Error('injected config write failure')
      } },
    }) },
  }
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    module: result, exports: result.exports, Buffer,
    require: name => overrides[name] || nativeRequire(name),
  }, { filename })
  return result.exports.routes
}

// 使用真实路由签名调用接口，保留 JSON 反序列化错误与 HTTP 状态供断言。
function call(routes, method, body = {}) {
  let result
  routes[`${method} /dashboard/api/jm-allowlist`]({ method, body: typeof body === 'string' ? body : JSON.stringify(body) }, { end: value => { result = value } })
  return result
}

// 验证鉴权、QQ 号校验、增删、失败回滚、损坏文件保护和列表上限。
async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jm-allowlist-route-'))
  const state = { authorized: false, fail: false }
  const routes = loadRoutes(dataDir, state)
  const file = path.join(dataDir, 'jm-private-allowlist.json')
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'))
  try {
    for (const method of ['GET', 'POST', 'DELETE']) assert.equal(call(routes, method, { userId: '10001' }).status, 403)
    assert.equal(fs.existsSync(file), false, '未授权请求不能创建文件')
    state.authorized = true
    const empty = call(routes, 'GET').data
    assert.equal(empty.ok, true)
    assert.deepEqual([...empty.accounts], [])
    assert.equal(fs.existsSync(file), false, '读取不能创建文件')
    for (const body of ['{', null, {}, { userId: 10001 }, { userId: '' }, { userId: '01234' }, { userId: '1234' }, { userId: '1234567890123' }, { userId: '__proto__' }, { userId: '10001x' }, { userId: '10001 20002' }]) {
      assert.equal(call(routes, 'POST', body).status, 400, JSON.stringify(body))
      assert.equal(call(routes, 'DELETE', body).status, 400, JSON.stringify(body))
    }
    assert.equal(fs.existsSync(file), false, '非法请求不能创建文件')
    assert.equal(call(routes, 'DELETE', { userId: '10001' }).status, 400)
    assert.equal(call(routes, 'DELETE', { userId: '10001' }).data.message, '该账号不在允许列表中')

    const added = call(routes, 'POST', { userId: ' 10001 ' })
    assert.equal(added.status, 200)
    assert.deepEqual([...added.data.accounts], ['10001'])
    assert.equal(added.data.message, '账号已添加')
    assert.deepEqual(read(), { version: 1, accounts: ['10001'] })
    const duplicate = call(routes, 'POST', { userId: '10001' })
    assert.equal(duplicate.data.message, '该账号已在允许列表中')
    assert.deepEqual(read(), { version: 1, accounts: ['10001'] }, '重复添加不改动文件')
    assert.deepEqual([...call(routes, 'POST', { userId: '20002' }).data.accounts], ['10001', '20002'])

    const before = fs.readFileSync(file, 'utf8')
    state.fail = true
    assert.equal(call(routes, 'POST', { userId: '30003' }).status, 500)
    assert.equal(call(routes, 'DELETE', { userId: '10001' }).status, 500)
    assert.equal(fs.readFileSync(file, 'utf8'), before, '写入失败后保持原文件')
    assert.deepEqual([...call(routes, 'GET').data.accounts], ['10001', '20002'])
    state.fail = false
    const removed = call(routes, 'DELETE', { userId: '10001' })
    assert.equal(removed.status, 200)
    assert.deepEqual([...removed.data.accounts], ['20002'])
    assert.equal(removed.data.message, '账号已移除')
    assert.deepEqual(read(), { version: 1, accounts: ['20002'] })

    fs.writeFileSync(file, '{ broken')
    assert.equal(call(routes, 'GET').status, 500)
    assert.equal(call(routes, 'POST', { userId: '30003' }).status, 500)
    assert.equal(call(routes, 'DELETE', { userId: '20002' }).status, 500)
    assert.equal(fs.readFileSync(file, 'utf8'), '{ broken', '损坏文件不能被覆盖')

    const full = Array.from({ length: 200 }, (_, index) => String(10000 + index))
    fs.writeFileSync(file, JSON.stringify({ version: 1, accounts: full }))
    const overflow = call(routes, 'POST', { userId: '99999' })
    assert.equal(overflow.status, 400)
    assert.match(overflow.data.message, /最多 200/)
    assert.equal(fs.readFileSync(file, 'utf8'), JSON.stringify({ version: 1, accounts: full }), '超出上限时不改动文件')
    assert.deepEqual(call(routes, 'DELETE', { userId: '10000' }).data.accounts.length, 199)

    fs.writeFileSync(file, JSON.stringify({ version: 1, accounts: ['1234'] }))
    assert.equal(call(routes, 'GET').status, 500, '非法账号的存量文件视为损坏')
    fs.writeFileSync(file, JSON.stringify({ version: 2, accounts: [] }))
    assert.equal(call(routes, 'GET').status, 500, '未知版本视为损坏')
    console.log('jm allowlist route tests passed: authorization, validation, add/remove, rollback, corrupt file, size limit')
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
