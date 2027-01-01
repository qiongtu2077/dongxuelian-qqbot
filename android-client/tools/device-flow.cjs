'use strict'
/**
 * MODULE: 以正式的控制台模块和独立 Debug 应用执行 Android 设备回归。
 * 仅绑定本机临时端口，禁止指向真实设备、生产数据或已绑定的安装。
 * 临时证书及配对信息随测试结束回收，禁止将夹具写入控制台日志。
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { createHash, generateKeyPairSync, X509Certificate } = require('node:crypto')
const {setTimeout:wait}=require('node:timers/promises')
const { execFile, execFileSync } = require('node:child_process')
const { once } = require('node:events')
const ts = require('typescript')
const sharp = require('sharp')
const { tmpdir } = require('node:os')
const { join, dirname, basename } = require('node:path')
const run = require('node:util').promisify(execFile)
const { LIAN_TEST_ADB: bridge, LIAN_TEST_SERIAL: serial } = process.env
const app = 'app.lian.mobile.debug'
const permission='android.permission.POST_NOTIFICATIONS'
const runner = app + '.test/androidx.test.runner.AndroidJUnitRunner'
const fixtureFile = 'files/fixture.json'
const coldReadyFile = 'files/station-cold-ready'
const profile = 'no_backup/lianboard/connection.v1'
const screens = ['start','home','control','resources','offline','blossom','station','station-control','station-resources']

// --- 指定模拟器内的临时测试资料 --- //

// 限制目标为操作者指定的本机安卓模拟器，不选择首个连接设备。
async function adb(...args) {
  const result = await run(bridge, ['-s',serial,...args], {windowsHide:true,timeout:args.includes('app.lian.mobile.DeviceFlowTest#embeddedTools')?180000:90000,maxBuffer:1048576})
  return result.stdout.trim()
}

// 用标准输入传递本次临时材料，不通过命令行参数发送配对码。
async function sendFixture(value) {
  const task = run(bridge, ['-s',serial,'shell','-T',`run-as ${app} sh -c 'umask 077; mkdir -p files && cat > ${fixtureFile}'`],
    {windowsHide:true,timeout:12000})
  task.child.stdin.end(JSON.stringify(value))
  await task
}

// 每个场景使用新进程，确认跨进程持久化有效，错误时只打印脱敏的测试摘要。
async function scenario(name) {
  let output
  try {
    output = await adb('shell','am','instrument','-w','-e','class',`app.lian.mobile.DeviceFlowTest#${name}`,runner)
    if (output.includes('OK (1 test)')) {
      console.log('PASS Android',name)
      return
    }
  } catch (error) {
    // 部分设备在断言失败时返回非零退出码，仪器报告仍在标准输出中。
    if (!error.stdout) throw error
    output = error.stdout
  }
  // 只取异常类型与源码位置，禁止将包含实际值的断言正文写入日志。
  const type = output.match(/\b[\w.]+(?:Failure|Error|Exception)\b/)?.[0] || 'instrumentation'
  const location = output.match(/DeviceFlowTest\.kt:\d+/)?.[0] || ''
  const tls = output.includes('证书或主机名校验失败') ? ' TLS 校验失败' : ''
  throw new Error(`Android ${name} failed: ${type} ${location}${tls}`)
}

// --- 隔离控制台与证书轮换 --- //

// 只在隔离实例中临时预置两个群，验证切换草稿不产生远程写入，退出后恢复原始夹具。
async function withStationGroups(root, exercise) {
  const filename = join(root,'data','bot-participation.json')
  const previous = fs.existsSync(filename) ? fs.readFileSync(filename) : null
  const fixture = JSON.stringify({version:1,privateEnabled:false,groups:{10001:true,10002:false},abusiveGroups:{}})
  fs.writeFileSync(filename,fixture)
  try {
    await exercise()
    assert.equal(fs.readFileSync(filename,'utf8'),fixture,'横屏查看与丢弃草稿不应修改群设置')
  } finally {
    if (previous) fs.writeFileSync(filename,previous)
    else fs.unlinkSync(filename)
  }
}

// 模拟器时钟可能落后宿主几秒，等待实际生效时刻，不修改设备时间或放松证书验证。
async function waitForCertificate(root) {
  const file=join(root,'data/lianboard-devices/identity/certificate.pem')
  const start=Date.parse(new X509Certificate(fs.readFileSync(file)).validFrom)
  const limit=Date.now()+15000
  while (Date.now()<limit) {
    if (Number(await adb('shell','date','+%s'))*1000 >= start) return
    await wait(500)
  }
  throw new Error('请检查测试模拟器时钟与证书生效时间')
}

// 仅在临时目录更换证书与私钥，保留实例和设备授权。
function rotateIdentity(root, server) {
  const identity = join(root,'data/lianboard-devices/identity')
  const key = generateKeyPairSync('ec',{namedCurve:'prime256v1',privateKeyEncoding:{type:'pkcs8',format:'pem'},
    publicKeyEncoding:{type:'spki',format:'pem'}}).privateKey
  fs.writeFileSync(join(identity,'private.pem'),key,{mode:0o600})
  execFileSync('openssl',['req','-x509','-new','-sha256','-days','1','-key','private.pem','-out','certificate.pem',
    '-subj','/CN=LianBoard Fixture','-addext','subjectAltName=IP:127.0.0.1','-addext','extendedKeyUsage=serverAuth'],
    {windowsHide:true,cwd:identity,env:{...process.env,MSYS_NO_PATHCONV:'1'},stdio:'pipe'})
  server.setSecureContext({key,cert:fs.readFileSync(join(identity,'certificate.pem'))})
}

// 复用正式 HTTPS 入口和路由。请求路径只在本进程中计数，不保存头或请求正文。
async function localServer(root) {
  const data = join(root,'data')
  Object.assign(process.env,{KOISHI_DIR:root,KOISHI_APP_DIR:root,DONGXUELIAN_AI_DATA_DIR:data,GLOBAL_LOCAL_MODE:'0',
    DASHBOARD_MOBILE_PUBLIC_ORIGIN:'https://127.0.0.1',DASHBOARD_LEGACY_MOBILE_DIR:'',DASHBOARD_LEGACY_AUTHORIZED_KEYS:''})
  // 仅在隔离实例提供可复现的内存样本，跨平台验证 62.5% 占用显示。
  process.env.RESOURCE_SCHEDULER_MEM_TOTAL_MB_OVERRIDE = '4096'
  process.env.RESOURCE_SCHEDULER_MEM_AVAILABLE_MB_OVERRIDE = '1536'
  fs.mkdirSync(data)
  // 隔离服务器只使用虚构的机器人号码，验证手机端不误用心跳尾号。
  fs.writeFileSync(join(root,'koishi.yml'),"selfId: '230165468'\n")
  fs.writeFileSync(join(data,'dashboard-admin-pwd.txt'),'fixture-only',{mode:0o600})
  fs.writeFileSync(join(data,'dashboard-group-names.json'),JSON.stringify({'10001':'测试群'}))
  // 45 天的合成日账，跨越每个快捷区间的边界。
  const usage={}
  for (let i=0;i<45;i++) {
    const date=new Date(Date.now()+8*3600000-i*86400000).toISOString().slice(0,10)
    const row={requests:1,readableRequests:1,total:1200+(i%4)*400,input:900+(i%4)*400,output:300}
    usage[date]={capabilities:{text:{...row,models:{'示例模型':row},purposes:{chat:row}}}}
  }
  fs.writeFileSync(join(data,'token-usage.json'),JSON.stringify(usage))
  const {seedTraces} = require('../../packages/koishi-plugin-dashboard/test/trace-samples')
  const {createMobileListener} = require('../../packages/koishi-plugin-dashboard/lib/mobile-listener')
  const {dispatch} = require('../../packages/koishi-plugin-dashboard/lib/router')
  const {rejectCrossSiteRequest} = require('../../packages/koishi-plugin-dashboard/lib/auth')
  const {mobileSession} = require('../../packages/koishi-plugin-dashboard/lib/mobile-auth')
  const {WebSocketServer} = require('ws')
  await seedTraces(data)
  const requests = []
  const faults = {losePairResponse:false, expireSession:false, alternateInstance:false, requireNewClient:false, missingStatus:false}
  const server = createMobileListener(async (req,res)=>{
    const url = new URL(req.url,'https://127.0.0.1')
    requests.push(url.pathname)
    // 仅模拟扫码桌面的二进制回显，不访问真实 QQ、VNC 或服务端协议。
    if (url.pathname==='/dashboard/sl-desktop/') {
      res.writeHead(200,{'Content-Type':'text/html'})
      return res.end(`<!doctype html><html><body><script>
        const socket = new WebSocket('wss://'+location.host+'/dashboard/sl-desktop/socket?ticket='+'a'.repeat(64))
        if (!['send','close','binaryType','onerror','onmessage','onopen','protocol','readyState'].every(k=>k in socket)) throw Error('desktop')
        socket.binaryType='arraybuffer'
        socket.onopen=()=>socket.send(new Uint8Array([0,128,255]))
        socket.onmessage=event=>{parent.desktopOK=String(new Uint8Array(event.data))==='0,128,255';socket.close()}
      </script></body></html>`)
    }
    // 用正式构建的两个前端验证工具页面，所有写入仍只落到本次隔离实例。
    const asset=/^\/(dashboard|agent)\/(assets\/[\w.-]+\.(js|css))?$/.exec(url.pathname)
    if(asset) {
      const dist=asset[1]==='agent'?'agent-console/dist':'koishi-plugin-dashboard/frontend/dist'
      const type=asset[3]==='js'?'application/javascript':asset[3]==='css'?'text/css':'text/html'
      res.writeHead(200,{'Content-Type':type+'; charset=utf-8'})
      return res.end(fs.readFileSync(join(__dirname,'../../packages',dist,asset[2]||'index.html')))
    }
    if ((faults.alternateInstance || faults.requireNewClient) && url.pathname.endsWith('/mobile/info')) {
      const info=require('../../packages/koishi-plugin-dashboard/lib/mobile-identity').publicMobileIdentity()
      if (faults.requireNewClient) info.minClientProtocol = 2
      if (faults.alternateInstance) info.instanceId = '00000000-0000-4000-8000-000000000000'
      res.writeHead(200,{'Content-Type':'application/json'})
      return res.end(JSON.stringify(info))
    }
    // 首页采样独立于本地导航。留出横屏切换和触摸的时间，避免测试只覆盖到热缓存。
    if (faults.slowResource && url.pathname.endsWith('/resource/status') && url.searchParams.get('view') === 'home') {
      faults.slowResource = false
      await wait(4000)
    }
    if (faults.missingStatus && url.pathname.endsWith('/bot/status')) {
      res.writeHead(404)
      return res.end('{}')
    }
    if (faults.loseControl && req.method==='POST' && url.pathname.endsWith('/mobile/control')) {
      faults.loseControl=false
      res.end=()=>res.destroy()
    }
    if (faults.losePairResponse && url.pathname.endsWith('/mobile/pair')) {
      // 真正提交注册事务后才断开响应，模拟配对后掉线。
      faults.losePairResponse=false
      res.end=()=>res.destroy()
    }
    if (faults.expireSession && url.pathname.endsWith('/bot/status')) {
      faults.expireSession=false
      require('../../packages/koishi-plugin-dashboard/lib/mobile-state').updateMobileRegistry(registry=>{
        registry.sessions=[]
      })
      res.writeHead(401)
      return res.end(JSON.stringify({ok:false,code:'AUTH_REQUIRED'}))
    }
    // 令切网恢复时的一次读操作明显变慢，仍须复用既有身份。
    if (faults.slowStatus && url.pathname.endsWith('/bot/status')) {
      const delay = faults.slowStatus
      faults.slowStatus = false
      await wait(delay)
      // 冷启动与屏幕旋转耗时因设备而异。仪器确认已点进外观页后再返回，预留 HTTPS 超时余量。
      if (faults.coldStart) {
        const deadline = Date.now() + 4500
        while (Date.now() < deadline) {
          const state = await adb('shell',`run-as ${app} sh -c 'if test -e ${coldReadyFile}; then echo ready; fi'`)
          if (state === 'ready') break
          await wait(100)
        }
      }
    }
    if (!rejectCrossSiteRequest(req,res) && !dispatch(req,res,url.pathname,url)) {res.writeHead(404);res.end('{}')}
  })
  const desktop = new WebSocketServer({noServer:true})
  server.on('upgrade',(req,socket,head)=>{
    if (!mobileSession(req)?.session.tools || req.url!=='/dashboard/sl-desktop/socket?ticket='+'a'.repeat(64)) return socket.destroy()
    desktop.handleUpgrade(req,socket,head,client=>client.on('message',bytes=>client.send(bytes)))
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  return {server,requests,faults}
}

// 用网页端同一个编码器生成带静区的黑白图，交给 Android 端独立解码。
async function pairingPixels(ticket) {
  const file=join(__dirname,'../../packages/koishi-plugin-dashboard/frontend/src/vendor/qrcodegen.ts')
  const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{
    target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS,
  }}).outputText
  const api={}
  require('node:vm').runInNewContext(js,{exports:api})
  const qr=api.encodeQrText(JSON.stringify(ticket))
  const width=qr.size+8
  const pixels=Buffer.alloc(width*width,255)
  for(let y=0;y<qr.size;y++) for(let x=0;x<qr.size;x++) {
    if(qr.getModule(x,y)) pixels[(y+4)*width+x+4]=0
  }
  const png=await sharp(pixels,{raw:{width,height:width,channels:1}}).resize(width*5,width*5,{kernel:'nearest'}).png().toBuffer()
  return png.toString('base64')
}

// 调试桥分配端口后可能尚未接通宿主。仅在测试前检查自建映射，不重放任何业务请求。
async function checkMapping(server, port) {
  let reached = false
  const connected = () => { reached = true }
  server.once('connection', connected)
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      await adb('shell','toybox','nc','-w','2','-z','127.0.0.1',String(port))
      await wait(250)
      if (reached) return
    }
    throw new Error('宿主机未收到模拟器的连接')
  } catch (error) {
    throw new Error('回环检查失败，请重连专用模拟器并检查 adb reverse 和 toybox nc', {cause:error})
  } finally {
    server.off('connection', connected)
  }
}

// 用两条独立回环映射模拟同证换址、断链、恢复和换证。
async function exercise(root,server,requests,ports,faults,runtime,granted) {
  const mobile = require('../../packages/koishi-plugin-dashboard/lib/mobile-auth')
  const state = require('../../packages/koishi-plugin-dashboard/lib/mobile-state')
  const {publicMobileIdentity} = require('../../packages/koishi-plugin-dashboard/lib/mobile-identity')
  const host = 'tcp:' + server.address().port
  for(let i=0;i<2;i++) {
    const port = Number(await adb('reverse','--no-rebind','tcp:0',host))
    assert(Number.isSafeInteger(port) && port > 0 && port <= 65535)
    ports.push(port)
    await checkMapping(server, port)
  }
  const [first,second]=ports.map(port=>'https://127.0.0.1:'+port)
  const pair = mobile.createPairing(first,'隔离控制台','local')
  const {samples} = require('../../packages/koishi-plugin-dashboard/test/trace-samples')
  await sendFixture({...pair,alternate:second,traceLabels:samples.map(row=>row.slice(2))})
  await waitForCertificate(root)
  faults.requireNewClient = true
  await scenario('clientUpgrade')
  assert.deepEqual(requests, ['/dashboard/api/mobile/info'], '版本不符时只能读取公开信息')
  faults.requireNewClient = false
  await scenario('bind')
  assert.equal(requests.filter(path=>path.endsWith('/pair')).length,1)
  await scenario('embeddedTools')
  assert.equal(state.readMobileRegistry().maxDevices,7,'内置工具未写入隔离策略')
  assert(!requests.some(path=>path.endsWith('/login')||path.endsWith('/admin/verify')),'工具不应请求网页口令')
  faults.missingStatus = true
  await scenario('serverUpgrade')
  faults.missingStatus = false
  const start = requests.length
  faults.expireSession = true
  faults.slowStatus = 1200
  await scenario('networkRecovery')
  assert.equal(faults.slowStatus,false,'弱网场景未经过延迟响应')
  assert.equal(requests.slice(start).filter(path=>path.endsWith('/authenticate')).length,3,'冷启动、401 续期、恢复网络各登录一次')
  assert(!requests.slice(start).some(path=>path.endsWith('/pair')))
  // 只在验证在线界面时写入本进程的模拟心跳，移除后仍有配置号但不再展示。
  const heartbeat=join(root,'data','bot-connection.json')
  const startedAt=Date.now()
  for(const name of ['themeModes','stationOperations','stationColdStart','channelSettings','resumeAndNavigate','consoleFlow']) {
    faults.coldStart = name === 'stationColdStart'
    if (faults.coldStart) {
      await adb('shell','run-as',app,'rm','-f',coldReadyFile)
      faults.slowStatus = 4000
    }
    faults.slowResource = name === 'themeModes'
    const start = requests.length
    const at = Date.now()
    fs.writeFileSync(heartbeat,JSON.stringify({pid:process.pid,adapter:'connected',account:'online',
      at,startedAt,masked:'••••468',nickname:'莲莲测试号',
      accountHash:createHash('sha256').update(`${at}:230165468`).digest('hex')}))
    if (name === 'stationOperations') {
      const before = state.readMobileRegistry().controls?.length ?? 0
      await withStationGroups(root,()=>scenario(name))
      assert.equal(state.readMobileRegistry().controls?.length ?? 0,before,'横屏回归不得产生控制命令')
    } else await scenario(name)
    if (name === 'stationColdStart') assert.equal(faults.slowStatus,false,'冷启动须重新检查机器人状态')
    if (name === 'themeModes') {
      assert.equal(faults.slowResource,false,'横屏首页未请求资源采样')
      assert.equal(requests.slice(start).filter(path=>path.endsWith('/resource/status')).length,2,
        '首屏和资源详情应各请求一次，短时间内来回切换不能重复采样')
    }
  }
  fs.unlinkSync(heartbeat)
  // 服务端真实落盘，单群设置与私聊允许名单互不干扰。
  assert.equal(JSON.parse(fs.readFileSync(join(root,'data','ai-random-voice-rate.json'),'utf8'))['679001'],0.125)
  assert.deepEqual(JSON.parse(fs.readFileSync(join(root,'data','jm-private-allowlist.json'),'utf8')).accounts,[])
  const accepted=state.readMobileRegistry().controls.length
  faults.loseControl=true
  await scenario('controlRecovery')
  assert.equal(state.readMobileRegistry().controls.length,accepted+2,'断链后只能回查，不得自动重发')
  if (runtime) {
    if (granted) await adb('shell','pm','revoke',app,permission)
    const before=requests.length
    await scenario('denied')
    assert(!requests.slice(before).some(path=>path.includes('/reminders')))
    await adb('shell','pm','grant',app,permission)
  }
  const notificationsStart=requests.length
  await scenario('notifications')
  assert(requests.slice(notificationsStart).some(path=>path.endsWith('/reminders/confirm')))
  faults.alternateInstance=true
  await scenario('rejectOtherServer')
  faults.alternateInstance=false
  assert(requests.at(-1).endsWith('/mobile/info'),'实例不符后禁止继续提交授权证明')
  await adb('reverse','--remove','tcp:'+ports[1])
  await scenario('offline')
  await adb('reverse','--no-rebind','tcp:'+ports[1],host)
  await checkMapping(server, ports[1])
  rotateIdentity(root,server)
  await waitForCertificate(root)
  await sendFixture({fingerprint:publicMobileIdentity().fingerprint})
  await scenario('rotateAndUnbind')
  const after = state.readMobileRegistry()
  assert.equal(after.sessions.length,0)
  assert(after.devices[0].revokedAt)
  await sendFixture(mobile.createPairing(first,'隔离控制台','local'))
  await scenario('paste')
  const device = state.readMobileRegistry().devices.find(row=>!row.revokedAt)
  assert(device)
  mobile.revokeMobileDevice(device.id,'local')
  await scenario('revoked')
  assert.equal(state.readMobileRegistry().sessions.length,0)
  const scan=mobile.createPairing(first,'隔离控制台','local')
  await sendFixture({...scan,qr:await pairingPixels(scan)})
  faults.losePairResponse = true
  const before = requests.length
  await scenario('scanAndRecover')
  assert.equal(requests.slice(before).filter(path=>path.endsWith('/pair')).length,1)
  assert.equal(state.readMobileRegistry().devices.filter(d=>!d.revokedAt).length,1)
  mobile.revokeMobileDevice(state.readMobileRegistry().devices.find(d=>!d.revokedAt).id,'local')
  await scenario('revoked')
}

// 留存供检查的合成画面，输出目录由 Gradle 构建忽略规则覆盖。
async function readScreens() {
  const dir=join(__dirname,'../app/build/reports/device-flow')
  fs.mkdirSync(dir,{recursive:true})
  for (const name of screens) {
    const {stdout}=await run(bridge,['-s',serial,'exec-out','run-as',app,'cat',`files/ui-${name}.png`],
      {windowsHide:true,encoding:'buffer',timeout:12000,maxBuffer:4*1024*1024})
    assert.equal(stdout.readUInt32BE(0),0x89504e47)
    fs.writeFileSync(join(dir,name+'.png'),stdout)
  }
}

// --- 执行与清理 --- //

// 仅管理本轮创建的回环映射和测试包数据，永远不改正式包或真实授权。
async function main() {
  assert(bridge && /^127\.0\.0\.1:\d{1,5}$/.test(serial),'须显式指定本机模拟器及 adb')
  assert.equal(await adb('get-state'),'device')
  assert((await adb('shell','pm','list','instrumentation')).includes(runner))
  const exists = await adb('shell',`run-as ${app} sh -c 'if test -e ${profile} || test -e ${profile}.bak || test -e ${profile}.new || test -e ${fixtureFile}; then echo busy; fi'`)
  assert.equal(exists,'','请使用没有已绑定资料的独立测试包')
  const runtime=Number(await adb('shell','getprop','ro.build.version.sdk'))>=33
  const granted=runtime && (await adb('shell','dumpsys','package',app)).includes(permission+': granted=true')
  const root = fs.mkdtempSync(join(tmpdir(),'lian-client-flow-'))
  const ports=[]
  let server
  try {
    const isolated=await localServer(root)
    server=isolated.server
    await exercise(root,server,isolated.requests,ports,isolated.faults,runtime,granted)
    await readScreens()
  } finally {
    const port=server?.address()?.port
    server?.closeAllConnections()
    if (server) await new Promise(done=>server.close(done))
    if (dirname(root)===tmpdir() && basename(root).startsWith('lian-client-flow-')) fs.rmSync(root,{recursive:true,force:true})
    // 只恢复指定模拟器的连接以便回收临时映射，测试本身失败不做重放。
    await run(bridge,['connect',serial],{windowsHide:true,timeout:10000})
    if (runtime) await adb('shell','pm',granted?'grant':'revoke',app,permission)
    const list=await adb('reverse','--list')
    for(const target of ports) {
      if (list.split('\n').some(line=>line.trim().endsWith(` tcp:${target} tcp:${port}`))) {
        await adb('reverse','--remove','tcp:'+target)
      }
    }
    await adb('shell','run-as',app,'rm','-f',fixtureFile,coldReadyFile,...screens.map(name=>'files/ui-'+name+'.png'))
    // 开始前已拒绝任何带原资料的设备，只清除本轮测试产生的连接记录。
    await adb('shell','run-as',app,'rm','-f',profile)
  }
}
if (require.main === module) main().catch(error=>{console.error(error.message);process.exitCode=1})
module.exports = {withStationGroups}
