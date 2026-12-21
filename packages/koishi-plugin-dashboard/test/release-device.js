'use strict'
// 隔离发布夹具。每次认证均在新进程中读取同一份临时数据，不接触工作区的设备或配置。
const assert = require('node:assert/strict')
const {spawnSync} = require('node:child_process')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

// 首次走配对协议，切版后只允许同一把设备密钥签署全新的登录挑战。
function probe() {
  const {mobile, key, first} = JSON.parse(fs.readFileSync(0, 'utf8'))
  assert.equal(path.resolve(process.env.DONGXUELIAN_AI_DATA_DIR, 'lianboard-devices'), mobile)
  const identity = require('../lib/mobile-identity')
  const auth = require('../lib/mobile-auth')
  const state = require('../lib/mobile-state')
  const privateKey = crypto.createPrivateKey(key)
  const publicKey = crypto.createPublicKey(privateKey).export({type:'spki',format:'der'}).toString('base64')
  const deviceId = crypto.createHash('sha256').update(publicKey).digest('hex')
  // 临时设备私钥只经标准输入传入，不能出现在进程参数和测试日志中。
  const sign = fields => crypto.sign('sha256', Buffer.from(JSON.stringify(fields)), privateKey).toString('base64')
  if (first) {
    identity.ensureMobileIdentity()
    const pair = auth.createPairing(process.env.DASHBOARD_MOBILE_PUBLIC_ORIGIN, '回归设备', 'local')
    const signature = sign([1,'lianboard','pair',pair.instanceId,pair.pairingId,pair.expiresAt,pair.fingerprint,deviceId,pair.code])
    const session = auth.pairDevice({...pair,publicKey,confirmFingerprint:true,signature}, 'fixture')
    assert.equal(session.deviceId, deviceId)
  } else {
    const {instanceId} = identity.getMobileIdentity()
    const row = auth.deviceChallenge({instanceId,deviceId})
    const signature = sign([1,'lianboard','login',instanceId,deviceId,row.id,row.nonce,row.expiresAt,row.fingerprint])
    const session = auth.authenticateDevice({instanceId,deviceId,challengeId:row.id,signature}, 'fixture')
    assert.equal(session.deviceId, deviceId)
    assert.equal(session.instanceId, instanceId)
  }
  assert.equal(state.readMobileRegistry().devices.length, 1)
}

// 只给当前隔离应用生成证书和登记记录，保留切换前的文件摘要用于逐项核验。
function prepareDevice(appDir) {
  const data = path.join(appDir, 'data')
  const mobile = path.join(data, 'lianboard-devices')
  assert(!fs.existsSync(mobile))
  const key = crypto.generateKeyPairSync('ec', {namedCurve:'prime256v1'}).privateKey.export({type:'pkcs8',format:'pem'})
  // 让新进程重新加载路径与实例，避免模块缓存掩盖部署造成的数据丢失。
  function run(first) {
    const child = spawnSync(process.execPath, ['-e', 'require("./release-device").probe()'], {
      cwd: __dirname, windowsHide:true, timeout:15000, encoding:'utf8',
      input: JSON.stringify({mobile,key,first}),
      env: {...process.env, KOISHI_DIR:appDir, KOISHI_APP_DIR:appDir, DONGXUELIAN_AI_DATA_DIR:data,
        DASHBOARD_MOBILE_PUBLIC_ORIGIN:'https://192.0.2.42:8443'}
    })
    assert.equal(child.status, 0, child.error?.message || child.stderr)
  }
  // 登录会刷新会话，必须在重新登录前比较文件。
  function snapshot() {
    return ['identity/instance.json','identity/certificate.pem','identity/private.pem','registry.json']
      .map(name => crypto.createHash('sha256').update(fs.readFileSync(path.join(mobile, name))).digest('hex'))
  }
  run(true)
  const before = snapshot()
  // 调用者已经完成真实切换或失败回滚。
  return function verifyDevice() {
    assert.deepEqual(snapshot(), before)
    run(false)
  }
}

module.exports = {prepareDevice,probe}
