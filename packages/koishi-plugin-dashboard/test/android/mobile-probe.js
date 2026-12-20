'use strict'
// MODULE: 仅用于已授权的本机模拟器。临时编译探针，不安装应用，不读取原有设备数据。
const assert=require('node:assert/strict')
const {execFile}=require('node:child_process')
const {once}=require('node:events')
const {mkdtempSync,rmSync}=require('node:fs')
const {join,dirname,basename}=require('node:path')
const {tmpdir}=require('node:os')
const {randomBytes,X509Certificate}=require('node:crypto')
const {promisify}=require('node:util')
const run=promisify(execFile)
const {LIAN_TEST_ADB:adbPath,LIAN_TEST_SERIAL:serial,LIAN_TEST_ANDROID_JAR:android,LIAN_TEST_D8_JAR:d8,JAVA_HOME:jdk}=process.env
const options={windowsHide:true,timeout:30000}

// 所有操作固定发送至显式指定且已经连接的模拟器。
async function adb(...args) {
  const result=await run(adbPath,['-s',serial,...args],options)
  return result.stdout.trim()
}

// 构建独立的小型测试字节码，不接触正式 Android 工程或签名身份。
async function compileProbe(root) {
  const source=join(__dirname,'MobileProtocolProbe.java')
  await run(join(jdk,'bin','javac'),['--release','8','-encoding','UTF-8','-cp',android,'-d',root,source],options)
  await run(join(jdk,'bin','java'),['-cp',d8,'com.android.tools.r8.D8','--min-api','28','--lib',android,
    '--output',root,join(root,'MobileProtocolProbe.class')],options)
}

// 测试用配对信息通过标准输入传递，命令行和结果中不含一次性码。
async function runProbe(remote,config) {
  const args=['-s',serial,'shell','-T','CLASSPATH='+remote,'app_process','/system/bin','MobileProtocolProbe']
  const pending=run(adbPath,args,options)
  pending.child.stdin.end(JSON.stringify(config)+'\n')
  return (await pending).stdout.trim()
}

// 回收时只删除本轮随机路径和端口映射，不打断其他进程或其他实例。
async function cleanRemote(remote,port,hostPort) {
  if (port) {
    const pair='tcp:'+port+' tcp:'+hostPort
    if ((await adb('reverse','--list')).split('\n').some(line=>line.trim().endsWith(' '+pair))) {
      await adb('reverse','--remove','tcp:'+port)
    }
  }
  await adb('shell','rm','-f',remote)
}

// 执行错指纹与完整签名流程，独立确认服务端记录及旧会话失效。
async function main() {
  assert(adbPath && android && d8 && jdk && /^127\.0\.0\.1:\d{1,5}$/.test(serial),'请指定本机模拟器及测试工具')
  assert.equal(await adb('get-state'),'device')
  const root=mkdtempSync(join(tmpdir(),'lian-device-probe-'))
  const remote='/data/local/tmp/lian-probe-'+randomBytes(12).toString('hex')+'.dex'
  let secure,port,hostPort,pushed=false
  try {
    await compileProbe(root)
    Object.assign(process.env,{KOISHI_APP_DIR:root,KOISHI_DIR:root,DONGXUELIAN_AI_DATA_DIR:join(root,'data'),GLOBAL_LOCAL_MODE:'0'})
    const {getMobileIdentity}=require('../../lib/mobile-identity')
    const {createMobileListener}=require('../../lib/mobile-listener')
    const {createPairing}=require('../../lib/mobile-auth')
    const {readMobileRegistry}=require('../../lib/mobile-state')
    const {dispatch}=require('../../lib/router')
    const {rejectCrossSiteRequest}=require('../../lib/auth')
    let calls=0
    secure=createMobileListener((req,res)=>{
      calls++
      const url=new URL(req.url,'https://127.0.0.1')
      if (!rejectCrossSiteRequest(req,res) && !dispatch(req,res,url.pathname,url)) {res.writeHead(404);res.end('{}')}
    })
    secure.listen(0,'127.0.0.1')
    await once(secure,'listening')
    hostPort=secure.address().port
    await adb('push',join(root,'classes.dex'),remote)
    pushed=true
    await adb('shell','chmod','444',remote)
    port=Number(await adb('reverse','--no-rebind','tcp:0','tcp:'+hostPort))
    assert(Number.isInteger(port) && port>0 && port<65536)
    const {cert,fingerprint}=getMobileIdentity()
    const {code}=createPairing('https://127.0.0.1:'+port,'模拟器隔离测试','local')
    const fixture={port,certificate:new X509Certificate(cert).raw.toString('base64'),code,fingerprint}
    const mismatch=fingerprint.slice(0,-1)+(fingerprint.endsWith('a')?'b':'a')
    assert.equal(await runProbe(remote,{...fixture,fingerprint:mismatch}),'PIN_REJECTED')
    assert.equal(calls,0)
    assert.equal(await runProbe(remote,fixture),'ANDROID_FLOW_OK')
    const data=readMobileRegistry()
    assert.equal(data.sessions.length,0)
    assert.equal(data.devices.length,1)
    assert(data.devices[0].revokedAt)
    assert(data.audits.some(row=>row.event==='device.revoked' && row.actorId===data.devices[0].id))
    console.log('PASS Android',await adb('shell','getprop','ro.build.version.release'),'TLS pin rejection before HTTP, manual pair, lost reply, signature login, replay, reminders and unbind')
  } finally {
    if (secure?.listening) {secure.closeAllConnections();await new Promise(resolve=>secure.close(resolve))}
    try {
      if (pushed) await cleanRemote(remote,port,hostPort)
    } finally {
      if (dirname(root)===tmpdir() && basename(root).startsWith('lian-device-probe-')) rmSync(root,{recursive:true,force:true})
    }
  }
}
main().catch(error=>{console.error(error);process.exitCode=1})
