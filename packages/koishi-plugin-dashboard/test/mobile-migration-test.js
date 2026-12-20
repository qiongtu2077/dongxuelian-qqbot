'use strict'
// MODULE: 隔离验证旧设备迁移。仅用本次生成的身份与临时数据，不访问实际 SSH 目录。
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { createHash, generateKeyPairSync, randomBytes, sign } = require('node:crypto')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { join, basename, dirname } = require('node:path')
const http = require('node:http')
const https = require('node:https')

const root = fs.mkdtempSync(join(tmpdir(), 'lian-migration-'))
const old = join(root, 'old')
const authorized = join(root, 'authorized_keys')
const host = '127.0.0.1:15150'
const origin = 'http://' + host
Object.assign(process.env, {KOISHI_DIR:root, KOISHI_APP_DIR:root, DONGXUELIAN_AI_DATA_DIR:join(root,'data'),
  DASHBOARD_LEGACY_MOBILE_DIR:old, DASHBOARD_LEGACY_AUTHORIZED_KEYS:authorized, GLOBAL_LOCAL_MODE:'1'})
delete process.env.DASHBOARD_MOBILE_PUBLIC_ORIGIN
const identity = require('../lib/mobile-identity')
const state = require('../lib/mobile-state')
const auth = require('../lib/auth')
const router = require('../lib/router')
const { TRUSTED_ACCESS_FILE, markSshRequest } = require('../lib/trusted-access')
const { startSshListener } = require('../lib/ssh-listener')
const { createMobileListener } = require('../lib/mobile-listener')

// --- 隔离的原授权与签名 --- //

// 按旧 Android 客户端的长度前缀格式编码公钥，与服务端代码独立实现。
function field(bytes) {
  const size = Buffer.alloc(4)
  size.writeUInt32BE(bytes.length)
  return Buffer.concat([size,bytes])
}

// 构造一部已绑定的旧手机，业务只读槽位和公钥行。
function makePhone(partner) {
  const {privateKey, publicKey:key} = generateKeyPairSync('rsa',{modulusLength:2048})
  const publicKey = key.export({type:'spki',format:'der'}).toString('base64')
  const {n,e} = key.export({format:'jwk'})
  const blob = Buffer.concat([field(Buffer.from('ssh-rsa')),field(Buffer.from(e,'base64url')),
    field(Buffer.concat([Buffer.of(0),Buffer.from(n,'base64url')]))]).toString('base64')
  const token = randomBytes(16).toString('hex')
  const path = join(old, partner?'partner.id':'device.id')
  const command = join(old,'entry.sh').split('\\').join('/')
  const line = `restrict,command="${command} device ${token}${partner?' partner':''}" ssh-rsa ${blob} lianboard-private-android${partner?'-partner':''}`
  fs.writeFileSync(path,token+'\n',{mode:0o600})
  return {publicKey,path,token,line,id:createHash('sha256').update(publicKey).digest('hex'),
    sign:fields=>sign('sha256',Buffer.from(JSON.stringify(fields)),privateKey).toString('base64')}
}

// 从旧隧道核对公钥与完整指纹后提交持有证明。
function prove(challenge,phone) {
  const {instanceId,id,nonce,expiresAt,fingerprint,address}=challenge
  return {challengeId:id,publicKey:phone.publicKey,confirmFingerprint:true,fingerprint,
    signature:phone.sign([1,'lianboard','migration',instanceId,phone.id,id,nonce,expiresAt,fingerprint,address])}
}

// 用同一个密钥在新加密入口兑换一次性迁移资格。
function redeem(grant, phone, purpose='migrate') {
  const {instanceId,pairingId,expiresAt,fingerprint,code}=grant
  return {protocol:1,instanceId,pairingId,code,fingerprint,confirmFingerprint:true,publicKey:phone.publicKey,
    signature:phone.sign([1,'lianboard',purpose,instanceId,pairingId,expiresAt,fingerprint,phone.id,code])}
}

// --- 生产路由与隔离监听 --- //

// 在 Windows 通过命名管道隔离私有来源，Linux 直接启动项目的 Unix 监听器。
function privateListener(handler) {
  if (process.platform !== 'win32') return startSshListener(handler)
  const pipe = '\\\\.\\pipe\\'+basename(root)
  return http.createServer((req,res)=>{markSshRequest(req);handler(req,res)}).listen(pipe)
}

// 每次都新建连接，避免在断连和配对回包场景沿用之前的请求。
function request(server, path, body, headers={},method=body?'POST':'GET') {
  const secure = server instanceof https.Server
  const address = server.address()
  // DELETE 也显式提交 JSON 长度，确保与浏览器发送的取消请求一致。
  const payload=body?JSON.stringify(body):''
  const target = typeof address==='string' ? {socketPath:address} : {host:'127.0.0.1',port:address.port}
  return new Promise((resolve,reject)=>{
    const req=(secure?https:http).request({...target,agent:false,method,
      path:'/dashboard/api/'+(path.startsWith('/')?path.slice(1):'mobile/'+path),ca:secure?identity.getMobileIdentity().cert:undefined,
      headers:{host,'content-type':'application/json','content-length':Buffer.byteLength(payload),...headers}},res=>{
      let text=''
      res.on('data',chunk=>{text+=chunk})
      res.on('end',()=>{try {resolve({...JSON.parse(text),status:res.statusCode})} catch(error) {reject(error)}})
    })
    req.on('error',reject)
    req.end(payload)
  })
}

// 受信来源可以查看设备和提交复核，但签发、改策略、撤销和追踪写入均须管理员密码。
async function verifyTunnelPermissions({tunnel,local}) {
  const sample={address:'https://127.0.0.1'}
  const preview={enabled:true,preview:true,confirmPreview:true}
  assert.equal((await request(tunnel,'devices')).status,200)
  assert.equal((await request(tunnel,'pairings',sample,{origin})).code,'ADMIN_REQUIRED')
  assert.equal((await request(tunnel,'policy',{maxDevices:5},{origin},'PUT')).code,'ADMIN_REQUIRED')
  assert.equal((await request(tunnel,'revoke',{id:'0'.repeat(64)},{origin})).code,'ADMIN_REQUIRED')
  assert.equal((await request(tunnel,'/message-trace/config',preview,{origin},'PUT')).code,'ADMIN_REQUIRED')
  assert.equal(state.readMobileRegistry().pairings.length,0)
  assert.equal(state.readMobileRegistry().maxDevices,10)
  assert.equal(fs.existsSync(join(root,'data/message-trace-config.json')),false)
  fs.writeFileSync(join(root,'data/dashboard-admin-pwd.txt'),'fixture-only',{mode:0o600})
  assert.equal((await request(tunnel,'/admin/verify',{password:'wrong'},{origin})).status,403)
  const verified=await request(tunnel,'/admin/verify',{password:'fixture-only'},{origin})
  assert.equal(verified.status,200)
  const headers={origin,'x-admin-token':verified.token}
  const created=await request(tunnel,'pairings',sample,headers)
  assert.equal(created.status,200)
  const cancel={id:created.pairing.pairingId}
  assert.equal((await request(tunnel,'pairings',cancel,{origin},'DELETE')).status,403)
  assert.equal((await request(tunnel,'pairings',cancel,headers,'DELETE')).status,200)
  assert.equal((await request(local,'pairings')).pairings.length,0)
  assert.equal((await request(tunnel,'policy',{maxDevices:5},headers,'PUT')).status,200)
  assert.equal((await request(tunnel,'/message-trace/config',preview,headers,'PUT')).status,200)
  auth.rotateSessionSecret()
  assert.equal((await request(tunnel,'pairings',sample,headers)).status,403)
  console.log('PASS trusted tunnel read, explicit admin confirmation for security changes and invalidation')
}

// 在专用入口上实际发起登录验证，禁止用本机来源或头部代替。
async function verifySource({tunnel,local,secure,owner,partner}) {
  const body={publicKey:owner.publicKey}
  const path='migration/challenge'
  assert.equal((await request(local,path,body,{origin})).status,403)
  assert.equal((await request(secure,path,body)).status,401)
  // 没有 Origin 的写请求在普通登录中间件即被拒绝。
  assert.equal((await request(tunnel,path,body)).status,401)
  assert.equal((await request(tunnel,path,body,{origin:'https://untrusted.invalid'})).status,403)
  assert.equal((await request(tunnel,path,body,{origin})).code,'LEGACY_UNAVAILABLE')
  process.env.DASHBOARD_MOBILE_PUBLIC_ORIGIN='https://127.0.0.1:'+secure.address().port
  const malformed = Buffer.concat([Buffer.from(body.publicKey,'base64'),Buffer.of(0)]).toString('base64')
  assert.equal((await request(tunnel,path,{publicKey:malformed},{origin})).code,'INVALID_KEY')
  const challenge = await request(tunnel,path,body,{origin})
  assert.equal(challenge.deviceId,owner.id)
  assert.equal(challenge.address,process.env.DASHBOARD_MOBILE_PUBLIC_ORIGIN)
  assert.equal(challenge.fingerprint,identity.getMobileIdentity().fingerprint)
  const proof = prove(challenge,owner)
  const bad = {...proof,signature:prove(challenge,partner).signature}
  assert.equal((await request(tunnel,'migration/authorize',bad,{origin})).code,'PROOF_INVALID')
  assert.equal((await request(tunnel,'migration/authorize',proof,{origin})).code,'CHALLENGE_INVALID')
  console.log('PASS isolated legacy transport, disabled config, canonical key and one-shot challenge')
}

// 只接受当前旧设备行，待用码、重复行、名额变动和服务器变更均不能继续。
async function verifyAuthorization({tunnel,secure,owner,partner,original,grant}) {
  const challenge = () => request(tunnel,'migration/challenge',{publicKey:owner.publicKey},{origin})
  for (const rows of [owner.line.replace(' device ',' pair '),owner.line+'\n'+owner.line,partner.line]) {
    fs.writeFileSync(authorized,rows)
    assert.equal((await challenge()).code,'LEGACY_UNAVAILABLE')
  }
  fs.writeFileSync(authorized,original)
  const claim = prove(await challenge(),owner)
  fs.writeFileSync(owner.path,'0'.repeat(32))
  assert.equal((await request(tunnel,'migration/authorize',claim,{origin})).code,'MIGRATION_CLOSED')
  fs.writeFileSync(owner.path,owner.token+'\n')
  const prior=await grant(owner)
  const ticket=await grant(owner)
  assert.equal((await request(secure,'migrate',redeem(prior,owner))).status,401)
  assert.equal((await request(secure,'pair',redeem(ticket,owner,'pair'))).status,401)
  assert.equal((await request(secure,'migrate',redeem(ticket,partner))).status,401)
  assert.equal((await request(secure,'migrate',{...redeem(ticket,owner),confirmFingerprint:false})).status,409)
  assert.equal((await request(secure,'migrate',{...redeem(ticket,owner),fingerprint:'0'.repeat(64)})).status,409)
  fs.writeFileSync(authorized,partner.line)
  assert.equal((await request(secure,'migrate',redeem(ticket,owner))).code,'MIGRATION_CLOSED')
  fs.writeFileSync(authorized,original)
  const server=process.env.DASHBOARD_MOBILE_PUBLIC_ORIGIN
  process.env.DASHBOARD_MOBILE_PUBLIC_ORIGIN='https://other.invalid'
  assert.equal((await request(secure,'migrate',redeem(ticket,owner))).code,'MIGRATION_CLOSED')
  process.env.DASHBOARD_MOBILE_PUBLIC_ORIGIN=server
  state.updateMobileRegistry(data=>{data.pairings.find(pair=>pair.id===ticket.pairingId).expiresAt=Date.now()-1})
  assert.equal((await request(secure,'migrate',redeem(ticket,owner))).status,401)
  assert.equal(state.readMobileRegistry().devices.length,0)
  console.log('PASS pending/duplicate/revoked slots, address, identity, purpose, fingerprint and expiry')
}

// 并发仅签发一次会话，同一设备重试只能取回登记结果，后续重新登录独立校验。
async function verifyRecovery({tunnel,local,secure,owner,partner,original,grant}) {
  const ticket=await grant(owner)
  const second=await grant(partner)
  assert.deepEqual((await request(local,'pairings')).pairings,[])
  assert.equal((await request(local,'migrate',redeem(ticket,owner))).status,403)
  const replies=await Promise.all([1,2].map(()=>request(secure,'migrate',redeem(ticket,owner))))
  assert.equal(replies.filter(row=>row.token).length,1)
  assert.equal(replies.filter(row=>row.recover && !row.token).length,1)
  const bound=await request(secure,'migrate',redeem(second,partner))
  assert.equal(bound.deviceId,partner.id)
  const challenge=await request(secure,'challenge',{instanceId:ticket.instanceId,deviceId:owner.id})
  const login=await request(secure,'authenticate',{instanceId:ticket.instanceId,deviceId:owner.id,challengeId:challenge.id,
    signature:owner.sign([1,'lianboard','login',ticket.instanceId,owner.id,challenge.id,challenge.nonce,challenge.expiresAt,challenge.fingerprint])})
  assert.equal(login.status,200)
  const persisted=fs.readFileSync(join(state.MOBILE_ROOT,'registry.json'),'utf8')
  for(const secret of [owner.token,partner.token,ticket.code,second.code,bound.token,login.token]) assert(!persisted.includes(secret))
  const list=await request(local,'devices')
  assert.equal(list.devices.length,2)
  assert(list.devices.every(device=>!device.legacy && !device.key))
  assert.equal((await request(secure,'unbind',{}, {authorization:'Bearer '+login.token})).status,200)
  assert.equal((await request(secure,'migrate',redeem(ticket,owner))).status,401)
  assert.equal((await request(tunnel,'migration/challenge',{publicKey:owner.publicKey},{origin})).code,'MIGRATION_CLOSED')
  assert.equal((await request(secure,'challenge',{instanceId:second.instanceId,deviceId:partner.id})).status,200)
  assert.equal(fs.readFileSync(authorized,'utf8'),original)
  for(const phone of [owner,partner]) assert.equal(fs.readFileSync(phone.path,'utf8'),phone.token+'\n')
  console.log('PASS two independent devices, one session, fresh login, no revival and untouched old files')
}

// --- 场景入口与清理 --- //

// 原始授权文件、监听器和证书全部在隔离环境内创建并回收。
async function main() {
  const servers=[]
  try {
    fs.mkdirSync(old,{mode:0o700})
    const owner=makePhone(false),partner=makePhone(true)
    const original=owner.line+'\n'+partner.line+'\n'
    fs.writeFileSync(authorized,original,{mode:0o600})
    identity.ensureMobileIdentity()
    fs.writeFileSync(TRUSTED_ACCESS_FILE,JSON.stringify({version:1,enabled:true,mode:'ssh',address:'127.0.0.1',origin}),{mode:0o600})
    // 复用正式请求来源校验与路由。
    const dispatch=(req,res)=>{
      const url=new URL(req.url,origin)
      if (!auth.rejectCrossSiteRequest(req,res) && !router.dispatch(req,res,url.pathname,url)) {res.writeHead(404);res.end('{}')}
    }
    const tunnel=privateListener(dispatch)
    const local=http.createServer(dispatch).listen(0,'127.0.0.1')
    const secure=createMobileListener(dispatch).listen(0,'127.0.0.1')
    servers.push(tunnel,local,secure)
    await Promise.all(servers.map(server=>once(server,'listening')))
    // 用各自的原设备密钥取得一次性资格。
    const grant=async phone=>{
      const row=await request(tunnel,'migration/challenge',{publicKey:phone.publicKey},{origin})
      assert.equal(row.status,200)
      const ticket=await request(tunnel,'migration/authorize',prove(row,phone),{origin})
      assert.equal(ticket.status,200)
      return ticket
    }
    const setup={owner,partner,original,tunnel,local,secure,grant}
    await verifyTunnelPermissions(setup)
    await verifySource(setup)
    await verifyAuthorization(setup)
    await verifyRecovery(setup)
  } finally {
    await Promise.all(servers.map(server=>new Promise(done=>server.close(done))))
    if(dirname(root)===tmpdir() && basename(root).startsWith('lian-migration-')) fs.rmSync(root,{recursive:true,force:true})
  }
}
main().catch(error=>{console.error(error);process.exitCode=1})
