'use strict'
const assert=require('node:assert/strict')
const fs=require('node:fs')
const http=require('node:http')
const https=require('node:https')
const {checkServerIdentity}=require('node:tls')
const {randomUUID,createHash,generateKeyPairSync,sign,X509Certificate}=require('node:crypto')
const {tmpdir}=require('node:os')
const {join}=require('node:path')
const root=fs.mkdtempSync(join(tmpdir(),'lian-device-test-'))
Object.assign(process.env,{KOISHI_DIR:root,KOISHI_APP_DIR:root,DONGXUELIAN_AI_DATA_DIR:join(root,'data'),GLOBAL_LOCAL_MODE:'1'})
const identity=require('../lib/mobile-identity')
const auth=require('../lib/auth')
const state=require('../lib/mobile-state')
const {spawnSync}=require('node:child_process')
const mobile=require('../lib/mobile-auth')
const {createMobileListener,startMobileListener}=require('../lib/mobile-listener')
const router=require('../lib/router')
const hash=text=>createHash('sha256').update(text).digest('hex')

// 测试设备只使用本轮临时生成的密钥。
function keys(type='ec') {
  const pair=generateKeyPairSync(type,type==='ec'?{namedCurve:'prime256v1'}:{modulusLength:2048})
  const publicKey=pair.publicKey.export({type:'spki',format:'der'}).toString('base64')
  return {publicKey,id:hash(publicKey),sign:data=>sign('sha256',Buffer.from(JSON.stringify(data)),pair.privateKey).toString('base64')}
}
// 构造配对请求，签名覆盖服务端交付的实例、截止时间和指纹。
function pairingProof(pair,key,extra={}) {
  return {protocol:1,instanceId:pair.instanceId,fingerprint:pair.fingerprint,confirmFingerprint:true,pairingId:pair.pairingId,code:pair.code,
    publicKey:key.publicKey,name:'测试设备',version:'test.1',signature:key.sign([1,'lianboard','pair',pair.instanceId,pair.pairingId,pair.expiresAt,pair.fingerprint,key.id,pair.code]),...extra}
}
// 以全新进程读取同一隔离数据目录。会话与失败锁定保留，未用的随机挑战不得跨重启复用。
function checkRestart(token,challengeId,instanceId) {
  const child=spawnSync(process.execPath,['-e',`
    const assert=require('node:assert/strict')
    const fs=require('node:fs')
    const mobile=require('./lib/mobile-auth')
    const {markMobileRequest}=require('./lib/mobile-transport')
    const {token,challengeId,instanceId}=JSON.parse(fs.readFileSync(0,'utf8'))
    const req={headers:{authorization:'Bearer '+token}}
    markMobileRequest(req)
    assert.equal(mobile.mobileSession(req).instanceId,instanceId)
    assert.equal(mobile.mobileLoginLimited('fixture-locked'),true)
    assert.throws(()=>mobile.authenticateDevice({challengeId},'fixture'),{code:'CHALLENGE_INVALID'})
  `],{cwd:join(__dirname,'..'),input:JSON.stringify({token,challengeId,instanceId}),encoding:'utf8',windowsHide:true,timeout:10000})
  assert.equal(child.status,0,child.stderr)
}

// 损坏的注册表要拒绝设备会话及公网口令，同时保持原文件供维护者恢复。
async function checkCorruptRegistry(request,token) {
  const file=join(state.MOBILE_ROOT,'registry.json')
  const saved=fs.readFileSync(file,'utf8')
  const altered=JSON.parse(saved)
  altered.sessions.find(row=>row.hash===hash(token)).expiresAt='9999999999999'
  const duplicate=JSON.parse(saved)
  duplicate.sessions.push(duplicate.sessions[0])
  const badKey=JSON.parse(saved)
  badKey.devices[0].key=badKey.devices[1].key
  const corruptReceipt={...JSON.parse(saved),controls:[{id:randomUUID(),state:'running',owner:-1}]}
  try {
    for (const invalid of ['{broken',JSON.stringify(altered),JSON.stringify(duplicate),JSON.stringify(badKey),JSON.stringify(corruptReceipt)]) {
      fs.writeFileSync(file,invalid)
      assert.equal((await request('logging',undefined,token)).status,503)
      assert.equal((await request('login',{password:'invalid'})).status,503)
      assert.equal((await request('mobile/info')).status,503)
      assert.equal(fs.readFileSync(file,'utf8'),invalid)
    }
  } finally {fs.writeFileSync(file,saved)}
  assert.equal((await request('logging',undefined,token)).status,200)
}

// 首次签发纳入明确的外部 IP，保留回环，并禁止配置变化后静默重签。
function freshIdentity() {
  process.env.DASHBOARD_MOBILE_PUBLIC_ORIGIN='https://*.example.invalid'
  assert.throws(()=>identity.ensureMobileIdentity(),/主机名无效/)
  process.env.DASHBOARD_MOBILE_PUBLIC_ORIGIN='https://192.0.2.42:8443/dashboard/'
  const issued=identity.ensureMobileIdentity()
  const cert=new X509Certificate(issued.cert)
  assert.equal(cert.checkIP('192.0.2.42'),'192.0.2.42')
  assert.equal(cert.checkIP('192.0.2.43'),undefined)
  assert.equal(cert.checkIP('127.0.0.1'),'127.0.0.1')
  process.env.DASHBOARD_MOBILE_PUBLIC_ORIGIN='https://192.0.2.43'
  assert.equal(identity.ensureMobileIdentity().fingerprint,issued.fingerprint)
  return issued
}

// 损坏的证书不得被自行替换，且原本机入口仍可作为修复通道。
async function checkBrokenIdentity(request) {
  const file=join(state.MOBILE_ROOT,'identity/certificate.pem')
  const saved=fs.readFileSync(file)
  const previous=console.error
  const notices=[]
  try {
    process.env.DASHBOARD_HTTPS_ENABLED='1'
    process.env.DASHBOARD_HTTPS_HOST='127.0.0.1'
    fs.writeFileSync(file,'invalid-test-certificate')
    console.error=(...args)=>notices.push(args.join(' '))
    assert.equal(startMobileListener(()=>{}),undefined)
    assert(notices.some(text=>text.includes('入口已停用')))
    assert.equal(fs.readFileSync(file,'utf8'),'invalid-test-certificate')
    assert.equal((await request('auth/session',undefined,undefined,{local:true})).mode,'local')
  } finally {
    console.error=previous
    fs.writeFileSync(file,saved)
    delete process.env.DASHBOARD_HTTPS_ENABLED
  }
}

/** 两台临时设备共用同一配置，验证权限、并发、重放和断线后按编号回查。 */
async function checkControls(request,first,second) {
  const path='mobile/control'
  assert.equal((await request(path)).status,401)
  assert.equal((await request(path,undefined,second)).status,200)
  assert.equal((await request(path,undefined,undefined,{headers:{cookie:'lian_device='+second}})).status,403)
  const {revision}=await request(path,undefined,first)
  assert.match(revision,/^[a-f0-9]{64}$/)
  assert.equal((await request(path,undefined,second)).revision,revision)
  const tokens=[first,second]
  const commands=tokens.map((_,i)=>({action:'rate',value:23+i,id:randomUUID(),revision}))
  assert.equal((await request(path,{...commands[0],value:-1},first)).status,400)
  const results=await Promise.all(commands.map((body,i)=>request(path,body,tokens[i])))
  assert.deepEqual(results.map(row=>row.status).sort(),[202,409])
  const index=results.findIndex(row=>row.status===202)
  const command=commands[index], owner=tokens[index], other=tokens[1-index]
  const read=path+'?id='+command.id
  const latest=await request(read,undefined,owner)
  assert.equal(latest.operation.state,'confirmed')
  assert.equal(latest.operation.id,command.id)
  assert.equal(latest.maxPerMinute,command.value)
  assert.notEqual(latest.revision,revision)
  assert.equal((await request(read,undefined,other)).operation,null)
  assert.equal((await request(path,command,owner)).operation.state,'confirmed')
  assert.equal((await request(path,command,other)).code,'OPERATION_CONFLICT')
  assert.equal((await request(path,{...command,value:99},owner)).code,'OPERATION_CONFLICT')
  assert.equal((await request(path,{...command,id:randomUUID()},other)).code,'CONFIG_CHANGED')
  const {audits}=state.readMobileRegistry()
  assert.equal(audits.filter(row=>row.event==='control.accepted.rate').length,1)
  assert.equal(audits.filter(row=>row.event==='control.confirmed.rate').length,1)
}

/** 仅替代服务管理器，控制路由、互斥与回执使用真实持久化路径。 */
async function checkServiceEvidence(request,token) {
  const runtime=require('../lib/protocol-runtime')
  const {withProtocolLock,serviceState,systemctl,switchProtocol}=runtime
  const path='mobile/control'
  const read=()=>request(path,undefined,token)
  let release
  const wait=new Promise(resolve=>{release=resolve})
  const calls=[]
  let serviceStatus='inactive'
  runtime.withProtocolLock=run=>run()
  runtime.serviceState=async()=>({state:serviceStatus})
  runtime.systemctl=async(action,unit)=>{
    calls.push([action,unit])
    await wait
    if (action==='restart') throw new Error('private-failure')
    serviceStatus=action==='stop'?'inactive':'active'
  }
  runtime.switchProtocol=async selected=>({selected,[selected]:{state:'active'}})
  try {
    const start={id:randomUUID(),revision:(await read()).revision,action:'start'}
    assert.equal((await request(path,start,token)).operation.state,'running')
    assert.equal((await request(path,start,token)).operation.state,'running')
    assert.equal((await request(path,{...start,id:randomUUID()},token)).code,'CONTROL_BUSY')
    release()
    assert.equal((await read()).operation.state,'confirmed')
    for (const action of ['restart','stop','protocolRestart']) {
      const body={id:randomUUID(),revision:(await read()).revision,action}
      assert.equal((await request(path,body,token)).status,202)
      const result=await read()
      assert.equal(result.operation.state,action==='restart'?'failed':'confirmed')
      assert(!JSON.stringify(result).includes('private-failure'))
    }
    assert.deepEqual(calls,['start','restart','stop'].map(action=>[action,'lian-koishi.service']))
  } finally {
    release()
    Object.assign(runtime,{withProtocolLock,serviceState,systemctl,switchProtocol})
  }
  // 模拟执行进程退出且没有持久化最终回执，查询时只能展示结果未知。
  const child=spawnSync(process.execPath,['-e','process.exit(0)'],{windowsHide:true})
  assert.equal(child.status,0)
  const interrupted=state.updateMobileRegistry(data=>{
    const row=data.controls.at(-1)
    row.owner=child.pid
    row.state='running'
    row.steps=['设备与配置版本已核对']
    return row.id
  })
  const afterExit=await read()
  assert.equal(afterExit.operation.state,'unknown')
  assert.equal(afterExit.operation.id,interrupted)
  const file=join(root,'data','bot-connection.json')
  const now=Date.now()
  const {connectionEvidence}=require('../lib/routes/mobile-control')
  assert.equal(connectionEvidence, require('../lib/routes/bot').connectionEvidence)
  const heartbeat={pid:process.pid,adapter:'connected',account:'online',at:now,startedAt:now-1500,masked:'••••123'}
  fs.writeFileSync(file,JSON.stringify(heartbeat))
  assert.equal(connectionEvidence(now).account,'online')
  assert.equal(connectionEvidence(now+75001).account,'unknown')
  fs.writeFileSync(file,JSON.stringify({...heartbeat,masked:'123456789',account:'mismatch'}))
  assert.equal(connectionEvidence(now).account,'mismatch')
  assert(!JSON.stringify(connectionEvidence(now)).includes('123456789'))
  fs.unlinkSync(file)
}

// --- 在线账号与设备权限 --- //

/** 从真实状态路由检查配对设备可见的昵称，换号、失效和旧心跳都不得沿用。 */
async function checkAccountNickname(request,token) {
  const config=join(root,'koishi.yml')
  const file=join(root,'data','bot-connection.json')
  const at=Date.now()
  const qq='123456789'
  const heartbeat={pid:process.pid,adapter:'connected',account:'online',at,startedAt:at-1500,
    masked:'••••789',accountHash:hash(`${at}:${qq}`),nickname:'莲莲🌙'}
  fs.writeFileSync(config,`selfId: '${qq}'\n`)
  fs.writeFileSync(file,JSON.stringify(heartbeat))
  try {
    const online=await request('bot/status',undefined,token)
    assert.equal(online.qq,qq)
    assert.equal(online.evidence.nickname,heartbeat.nickname)
    assert(!JSON.stringify(online).includes(heartbeat.accountHash))
    // 普通网页凭证、配对设备的 Cookie 和本机免密访问都不能继承原生凭证权限。
    for(const response of [
      await request('bot/status',undefined,auth.createToken()),
      await request('bot/status',undefined,undefined,{headers:{cookie:'lian_device='+token}}),
      await request('bot/status',undefined,undefined,{local:true}),
    ]) {
      assert.equal(response.evidence.account,'online')
      assert(!('nickname' in response.evidence))
    }
    for(const patch of [{accountHash:undefined},{adapter:'offline'},{account:'mismatch'},{account:'offline'},
      {nickname:'  '},{at:at-80000,startedAt:at-81000,accountHash:hash(`${at-80000}:${qq}`)}]) {
      fs.writeFileSync(file,JSON.stringify({...heartbeat,...patch}))
      assert(!('nickname' in (await request('bot/status',undefined,token)).evidence))
    }
    // 相同尾号的另一个账号不能借用旧心跳，即使旧进程尚未退出。
    fs.writeFileSync(file,JSON.stringify(heartbeat))
    fs.writeFileSync(config,"selfId: '987654789'\n")
    const changed=await request('bot/status',undefined,token)
    assert.equal(changed.evidence.account,'mismatch')
    assert(!('nickname' in changed.evidence))
  } finally {
    fs.unlinkSync(file)
    fs.unlinkSync(config)
  }
}

// --- 设备端到端联调 --- //

/** 真实回环入口独立验证网页与手机会话、配对和权限撤销。 */
async function main(){
  let secure,local
  let calls=0
  try {
    const initial=freshIdentity()
    assert.equal(identity.ensureMobileIdentity().fingerprint,initial.fingerprint)
    assert.equal(identity.ensureMobileIdentity().instanceId,initial.instanceId)
    assert.equal(identity.normalizeServerAddress('https://127.0.0.1:8443/dashboard/'),'https://127.0.0.1:8443')
    for(const address of ['http://127.0.0.1','https://user:pwd@127.0.0.1','https://127.0.0.1/?token=x','https://127.0.0.1/wrong']) assert.throws(()=>identity.normalizeServerAddress(address))
    const handler=(req,res)=>{
      calls++
      const url=new URL(req.url,'http://localhost')
      if(auth.rejectCrossSiteRequest(req,res)) return
      if(url.pathname==='/test/stream') {res.writeHead(200);res.write('ready');return}
      if(!router.dispatch(req,res,url.pathname,url)){res.writeHead(404);res.end('{}')}
    }
    secure=createMobileListener(handler)
    local=http.createServer(handler)
    await Promise.all([new Promise(r=>secure.listen(0,'127.0.0.1',r)),new Promise(r=>local.listen(0,'127.0.0.1',r))])
    const request=(path,body,token,options={})=>new Promise((resolve,reject)=>{
      const transport=options.local?http:https
      const port=(options.local?local:secure).address().port
      const req=transport.request({hostname:'127.0.0.1',port,path:'/dashboard/api/'+path,method:options.method || (body===undefined?'GET':'POST'),
        agent:false,ca:initial.cert,checkServerIdentity:(host,cert)=>checkServerIdentity(options.hostCheck || host,cert) ||
          (hash(cert.raw)!==(options.pin || initial.fingerprint)?new Error('fingerprint mismatch'):undefined),
        headers:{host:'127.0.0.1:'+port,'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{}),...options.headers}},res=>{
          let text='';res.setEncoding('utf8');res.on('data',data=>text+=data);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,...JSON.parse(text)}))
        })
      req.on('error',reject)
      if(body!==undefined) req.write(JSON.stringify(body))
      req.end()
    })
    const before=calls
    await assert.rejects(request('mobile/info',undefined,undefined,{pin:'0'.repeat(64)}),/fingerprint mismatch/)
    await assert.rejects(request('mobile/info',undefined,undefined,{hostCheck:'192.0.2.43'}),{code:'ERR_TLS_CERT_ALTNAME_INVALID'})
    assert.equal(calls,before)
    assert.equal((await request('mobile/info',undefined,undefined,{hostCheck:'192.0.2.42'})).status,200)
    await checkBrokenIdentity(request)
    assert.equal((await request('auth/session')).access,false)
    assert.equal((await request('auth/session',undefined,undefined,{local:true})).mode,'local')
    for(const path of ['release-status','gallery/image/anything','agent/stats','participation','mobile/devices']) {
      assert.equal((await request(path,undefined,undefined,{headers:{'x-forwarded-for':'127.0.0.1','x-real-ip':'127.0.0.1','x-forwarded-proto':'https'}})).status,401,path)
    }
    assert.equal((await request('auth/reset-password',{resetToken:'x'})).status,403)
    assert.equal((await request('mobile/pair',{},undefined,{local:true})).status,403)
    const info=await request('mobile/info')
    assert.equal(info.instanceId,initial.instanceId)
    const name='无域名隔离服务器'
    const pair=(await request('mobile/pairings',{address:'https://127.0.0.1:'+secure.address().port,name},undefined,{local:true})).pairing
    assert.equal(pair.name,name)
    // 手输不传编号和时间，只在独立核对指纹后取得精确签名参数。
    const manual={protocol:info.protocol,instanceId:info.instanceId,code:pair.code,confirmFingerprint:true,fingerprint:info.fingerprint}
    assert.equal((await request('mobile/pairing-info',{...manual,confirmFingerprint:false})).status,409)
    assert.equal((await request('mobile/pairing-info',{...manual,fingerprint:'0'.repeat(64)})).status,409)
    assert.equal((await request('mobile/pairing-info',manual,undefined,{local:true})).status,403)
    const metadata=await request('mobile/pairing-info',manual)
    assert.equal(metadata.status,200)
    assert.equal(metadata.pairingId,pair.pairingId)
    assert.equal(metadata.expiresAt,pair.expiresAt)
    assert(!('code' in metadata || 'token' in metadata))
    const key=keys()
    for(const override of [{confirmFingerprint:false},{fingerprint:'0'.repeat(64)},{instanceId:'another'},{protocol:0},{publicKey:'AAAA'},{signature:'AA=='}]) {
      const result=await request('mobile/pair',pairingProof(pair,key,override))
      assert(result.status>=400)
    }
    const bound=await request('mobile/pair',pairingProof({...metadata,code:pair.code},key))
    assert.equal(bound.status,200)
    assert.equal(bound.deviceId,key.id)
    assert.equal((await request('mobile/pairing-info',manual)).status,401)
    assert.match(bound.headers['set-cookie'][0],/Secure; HttpOnly; SameSite=Strict/)
    const recovered=await request('mobile/pair',pairingProof(pair,key))
    assert.equal(recovered.deviceId,bound.deviceId)
    assert.equal(recovered.recover,true)
    assert.equal(recovered.token,undefined)
    assert.equal((await request('logging',undefined,bound.token)).status,200)
    assert.equal((await request('participation',undefined,bound.token)).status,403)
    assert.equal((await request('mobile/pairings',{address:'https://127.0.0.1'},bound.token)).status,403)
    const other=keys('rsa')
    assert.equal((await request('mobile/pair',pairingProof(pair,other))).status,409)
    const concurrent=mobile.createPairing('https://127.0.0.1','同时配对','local')
    const competing=await Promise.all([request('mobile/pair',pairingProof(concurrent,other)),request('mobile/pair',pairingProof(concurrent,keys()))])
    assert.equal(competing.filter(row=>row.status===200).length,1)
    assert.equal(competing.filter(row=>row.status===409).length,1)
    const challenge=await request('mobile/challenge',{instanceId:initial.instanceId,deviceId:key.id})
    const login={instanceId:challenge.instanceId,deviceId:key.id,challengeId:challenge.id,version:'test.2',
      signature:key.sign([1,'lianboard','login',challenge.instanceId,key.id,challenge.id,challenge.nonce,challenge.expiresAt,challenge.fingerprint])}
    const session=await request('mobile/authenticate',login)
    assert.equal(session.status,200)
    assert.equal((await request('mobile/authenticate',login)).status,401)
    assert.equal((await request('message-trace/reminders',undefined,session.token)).status,200)
    // 设备可直接使用原生页面，不能借此进入网页登录管理、改策略或配置消息预览。
    assert.equal((await request('message-trace/today',undefined,session.token)).status,200)
    assert.equal((await request('mobile/devices',undefined,session.token)).status,200)
    assert.equal((await request('mobile/devices',undefined,undefined,{headers:{authorization:'Bearer invalid',cookie:'lian_device='+session.token}})).status,403)
    assert.equal((await request('mobile/policy',{maxDevices:9},session.token,{method:'PUT'})).status,403)
    assert.equal((await request('message-trace/config',undefined,session.token)).status,403)
    assert.equal((await request('auth/session',undefined,session.token)).admin,false)
    // 内置工具必须重新签名，普通登录的签名、Cookie 或自报用途均不能代替。
    const toolsChallenge=()=>request('mobile/challenge',{instanceId:initial.instanceId,deviceId:key.id,purpose:'tools'})
    const toolsLogin=(c,purpose)=>request('mobile/authenticate',{...login,challengeId:c.id,
      signature:key.sign([1,'lianboard',purpose,c.instanceId,key.id,c.id,c.nonce,c.expiresAt,c.fingerprint])})
    assert.equal((await toolsLogin(await toolsChallenge(),'login')).status,401)
    const tools=await toolsLogin(await toolsChallenge(),'tools')
    assert.equal(tools.status,200)
    assert.equal(tools.headers['set-cookie'],undefined)
    assert.equal((await request('auth/session',undefined,tools.token)).tools,true)
    assert.equal((await request('mobile/devices',undefined,tools.token)).canPair,true)
    assert.equal((await request('mobile/pairings',undefined,tools.token)).status,200)
    assert.equal((await request('participation',undefined,tools.token)).status,200)
    assert.equal((await request('participation',undefined,undefined,{headers:{cookie:'lian_device='+tools.token}})).status,401)
    assert.equal((await request('auth/session',undefined,session.token)).admin,false)
    const pending=await request('mobile/challenge',{instanceId:initial.instanceId,deviceId:key.id})
    for(let attempt=0;attempt<10;attempt++) mobile.recordMobileLogin('device.failed','fixture-locked',false)
    checkRestart(session.token,pending.id,initial.instanceId)
    await checkCorruptRegistry(request,session.token)
    fs.writeFileSync(join(root,'data/dashboard-admin-pwd.txt'),'fixture-admin')
    const verified=await request('admin/verify',{password:'fixture-admin'},session.token)
    assert.equal(verified.status,200)
    assert.equal(verified.device,true)
    assert.equal(verified.token,undefined)
    await checkControls(request,session.token,competing.find(row=>row.status===200).token)
    await checkServiceEvidence(request,session.token)
    await checkAccountNickname(request,session.token)
    assert.equal((await request('mobile/policy',{maxDevices:10},session.token,{method:'PUT'})).status,200)
    assert(state.readMobileRegistry().audits.some(row=>row.event==='device.policy' && row.actorId===key.id))
    assert.equal((await request('mobile/devices',undefined,session.token)).devices.length,2)
    const cookie=(await request('logging',undefined,undefined,{headers:{cookie:'lian_device='+session.token}}))
    assert.equal(cookie.status,200)
    // 改密只撤回设备的临时管理权限，原设备仍能以普通身份访问并用新密码复核。
    assert.equal((await request('auth/session',undefined,session.token)).admin,true)
    const changed=await request('auth/password',{type:'admin',oldPassword:'fixture-admin',newPassword:'fixture-updated'},session.token,{method:'PUT'})
    assert.equal(changed.status,200)
    const afterChange=await request('auth/session',undefined,session.token)
    assert.equal(afterChange.access,true)
    assert.equal(afterChange.admin,false,'改密后旧设备复核权限应立即失效')
    assert.equal((await request('mobile/devices',undefined,session.token)).status,200)
    assert.equal((await request('message-trace/config',undefined,session.token)).status,403)
    assert.equal((await request('admin/verify',{password:'fixture-updated'},session.token)).status,200)
    assert.equal((await request('mobile/devices',undefined,session.token)).status,200)
    auth.resetDashboardCredentials()
    assert.equal((await request('mobile/devices',undefined,session.token)).status,200)
    assert.equal((await request('message-trace/config',undefined,session.token)).status,403)
    assert.equal((await request('logging',undefined,session.token)).status,200)
    assert.equal((await request('participation',undefined,bound.token,{headers:{'x-admin-token':auth.createAdminToken()}})).status,401)
    const stream=await new Promise((resolve,reject)=>{
      const req=https.get({host:'127.0.0.1',port:secure.address().port,path:'/test/stream',agent:false,ca:initial.cert,headers:{authorization:'Bearer '+session.token}},res=>{
        res.once('data',()=>resolve({closed:new Promise(done=>res.once('close',()=>done('closed')))}))
      });req.on('error',reject)
    })
    const revoked=await request('mobile/revoke',{id:key.id},undefined,{local:true})
    assert.equal(revoked.status,200)
    assert.equal(await stream.closed,'closed')
    assert.equal((await request('participation',undefined,tools.token)).status,401)
    assert.equal((await request('logging',undefined,session.token)).status,401)
    assert.equal((await request('bot/status',undefined,session.token)).status,401)
    assert.equal((await request('message-trace/reminders',undefined,session.token)).status,401)
    assert.equal((await request('mobile/challenge',{instanceId:initial.instanceId,deviceId:key.id})).status,401)
    assert.equal((await request('mobile/pair',pairingProof(pair,key))).status,401)
    const cancelled=mobile.createPairing('https://127.0.0.1',undefined,'local')
    mobile.cancelPairing(cancelled.pairingId,'local')
    assert.equal((await request('mobile/pair',pairingProof(cancelled,keys()))).status,401)
    const expired=mobile.createPairing('https://127.0.0.1',undefined,'local')
    state.updateMobileRegistry(data=>{data.pairings.find(row=>row.id===expired.pairingId).expiresAt=Date.now()-1})
    assert.equal((await request('mobile/pair',pairingProof(expired,keys()))).status,401)
    state.updateMobileRegistry(data=>{data.failures={};data.maxDevices=1})
    const limited=mobile.createPairing('https://127.0.0.1',undefined,'local')
    assert.equal((await request('mobile/pair',pairingProof(limited,keys()))).code,'DEVICE_LIMIT')
    assert.equal((await request('mobile/policy',{maxDevices:0},undefined,{method:'PUT',local:true})).status,400)
    assert.equal((await request('mobile/policy',{maxDevices:10},undefined,{method:'PUT',local:true})).status,200)
    state.updateMobileRegistry(data=>{data.failures={}})
    for(let i=0;i<10;i++) assert.equal((await request('mobile/authenticate',{})).status,401)
    assert.equal((await request('mobile/authenticate',{})).status,429)
    const persisted=fs.readFileSync(join(state.MOBILE_ROOT,'registry.json'),'utf8')
    for(const secret of [pair.code,bound.token,session.token,concurrent.code]) assert(!persisted.includes(secret))
    assert(state.readMobileRegistry().audits.some(row=>!row.ok && row.source==='127.0.0.1'))
    assert(!JSON.stringify((await request('mobile/devices',undefined,undefined,{local:true}))).includes(other.publicKey))
    const certificate=fs.readFileSync(join(state.MOBILE_ROOT,'identity/certificate.pem'))
    identity.ensureMobileIdentity()
    assert(fs.readFileSync(join(state.MOBILE_ROOT,'identity/certificate.pem')).equals(certificate))
    console.log('PASS real TLS, external IP on loopback, fingerprint, manual pairing, ECDSA/RSA, replay, admin isolation, revocation, restart, corruption and lockout audit')
  } finally {
    secure?.closeAllConnections();local?.closeAllConnections()
    await Promise.all([secure,local].filter(Boolean).map(server=>new Promise(done=>server.close(done))))
    fs.rmSync(root,{recursive:true,force:true})
  }
}
main().catch(error=>{console.error(error);process.exitCode=1})
