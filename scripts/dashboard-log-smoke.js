'use strict'
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {tmpdir}=require('node:os')
const {join}=require('node:path')
const {pathToFileURL}=require('node:url')
const puppeteer=require('puppeteer-core')
const {ROOT,findBrowserExecutable}=require('./dashboard-smoke/runtime')
const frontend=join(ROOT,'packages/koishi-plugin-dashboard/frontend')
const artifacts=join(ROOT,'tmp/workspace/log-center')

async function start(root) {
  const data=join(root,'data')
  Object.assign(process.env,{KOISHI_APP_DIR:root,KOISHI_DIR:root,DONGXUELIAN_AI_DATA_DIR:data,GLOBAL_LOCAL_MODE:'1'})
  const {seedTraces}=require('../packages/koishi-plugin-dashboard/test/trace-samples')
  const {dispatch}=require('../packages/koishi-plugin-dashboard/lib/router')
  const {recordRuntime}=require('../packages/koishi-plugin-dongxuelian-ai/lib/diagnostics/message-trace/runtime')
  await seedTraces(data)
  recordRuntime('protocol.offline','onebot','fixture')
  recordRuntime('service.ready','bot')
  fs.writeFileSync(join(data,'dashboard-group-names.json'),JSON.stringify({'10001':'开发交流群'}))
  fs.writeFileSync(join(root,'koishi.log'),'2026-12-19 14:22:00 [I] dashboard 初始化完成\n2026-12-19 14:23:01 [E] onebot 连接失败\n')
  const {createServer}=await import(pathToFileURL(join(frontend,'node_modules/vite/dist/node/index.js')).href)
  const allowed=new Set(['auth/session','bot/activity','logging','message-trace/list','message-trace/detail','message-trace/today',
    'message-trace/incident','message-trace/incidents','message-trace/config','message-trace/activity','message-trace/known','message-trace/copy',
    'mobile/devices','mobile/pairings','mobile/policy','mobile/revoke'])
  const server=await createServer({root:frontend,server:{host:'127.0.0.1',port:0,hmr:false,cors:false},plugins:[{
    name:'log-center-fixture',configureServer(vite){
      vite.middlewares.use((req,res,next)=>{
        const url=new URL(req.url,'http://127.0.0.1')
        if (!url.pathname.startsWith('/dashboard/api/')) return next()
        if (!allowed.has(url.pathname.slice('/dashboard/api/'.length)) || !dispatch(req,res,url.pathname,url)) {
          res.writeHead(404,{'content-type':'application/json'});res.end('{}')
        }
      })
    },
  }]})
  await server.listen()
  return server
}

async function main(){
  const root=fs.mkdtempSync(join(tmpdir(),'lian-log-ui-'))
  fs.mkdirSync(artifacts,{recursive:true})
  let browser,server,page
  const errors=[]
  try {
    server=await start(root)
    const origin='http://127.0.0.1:'+server.httpServer.address().port
    browser=await puppeteer.launch({executablePath:findBrowserExecutable(),headless:true})
    page=await browser.newPage()
    page.setDefaultTimeout(12000)
    page.on('pageerror',e=>errors.push(e.message))
    page.on('response',r=>{if(r.status()>=400 && r.url().includes('/dashboard/api/')) errors.push(`${r.status()} ${r.url()}`)})
    await page.evaluateOnNewDocument(()=>{
      localStorage.setItem('dashboard_deploy_guide_skipped','true')
      localStorage.setItem('dashboard_active_tab','logs')
      localStorage.setItem('dashboard_theme','light')
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{
        if (!window.allowCopy) throw new DOMException('权限已拒绝','NotAllowedError')
        window.copiedTrace=text
      }}})
    })
    const wait=async text=>page.waitForFunction(t=>document.querySelector('.log-center')?.innerText.includes(t),{},text)
    async function click(text,selector='.log-center button') {
      await wait(text)
      const button=await page.evaluateHandle((text,selector)=>Array.from(document.querySelectorAll(selector)).find(el=>el.innerText.includes(text) && !el.disabled),text,selector)
      assert(button.asElement(),text)
      await button.asElement().click()
      await button.dispose()
    }
    async function capture(name,width,height) {
      await page.setViewport({width,height})
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
      const overflow=await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('.log-center,.log-center .card,.log-result,.log-event')].filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>[el.className,el.scrollWidth,el.clientWidth]))
      assert.deepEqual(overflow,[],name)
      await page.screenshot({path:join(artifacts,name+'.png'),fullPage:true})
    }
    await page.setViewport({width:1440,height:970})
    await page.goto(origin+'/dashboard/',{waitUntil:'networkidle0'})
    await wait('已自动恢复')
    assert.equal(await page.$$eval('.log-result',rows=>rows.length),10)
    await capture('traces',1440,970)
    await page.click('.log-filters input[type=checkbox]')
    await wait('未满足回复条件')
    await page.type('input[placeholder="昵称或账号"]','不存在的测试人员')
    await click('筛选')
    await wait('请检查账号在线状态')
    await click('重置')
    await wait('已自动恢复')
    await capture('traces-small',360,820)
    await click('已自动恢复','.log-result')
    await wait('协议确认')
    await capture('timeline',360,820)
    await click('复制脱敏记录')
    await wait('手动复制脱敏记录')
    const manual=await page.$eval('.log-manual',el=>el.value)
    await page.evaluate(()=>{window.allowCopy=true})
    await click('复制脱敏记录')
    await wait('已复制脱敏记录')
    const copy=await page.evaluate(()=>window.copiedTrace)
    assert.equal(copy,manual)
    assert.match(copy,/send.confirmed/)
    assert.doesNotMatch(copy,/示例正文|示例昵称|开发交流群/)
    await click('返回消息追踪')
    await wait('实际回复')
    await click('实际回复')
    await wait('共 2 条')
    await click('返回消息追踪')
    await click('运行动态')
    await wait('备用模型接管成功')
    await capture('activity',390,844)
    await click('异常汇总')
    await click('模型请求超时','.log-result')
    await wait('查看全部 2 条记录')
    await capture('incident',390,844)
    await click('标记已知悉')
    await wait('持续发生 · 已知悉')
    await click('查看全部 2 条记录')
    await wait('共 2 条')
    await click('已自动恢复','.log-result')
    await wait('切换备用模型')
    await click('返回消息追踪')
    await wait('共 2 条')
    await click('返回异常详情')
    await wait('已知悉')
    await click('返回异常汇总')
    await wait('异常趋势')
    await page.evaluate(()=>{localStorage.setItem('dashboard_theme','graphite-blue');window.dispatchEvent(new StorageEvent('storage',{key:'dashboard_theme'}))})
    await capture('incidents',1280,880)
    await click('原始日志')
    await wait('初始化完成')
    await page.click('.filter-row input[type=checkbox]')
    await page.waitForFunction(()=>document.querySelectorAll('.log-line').length===1)
    await wait('连接失败')
    await capture('raw',360,820)
    await click('消息追踪','.log-tabs button')
    await wait('全局正文预览')
    page.once('dialog',d=>d.dismiss())
    await page.click('.log-actions .log-check:nth-child(2) input')
    assert.equal(await page.$eval('.log-actions .log-check:nth-child(2) input',el=>el.checked),false)
    page.once('dialog',d=>d.accept())
    await page.click('.log-actions .log-check:nth-child(2) input')
    await wait('示例正文')
    await page.click('.log-actions .log-check:first-child input')
    await wait('追踪已暂停')
    await click('原始日志')
    await wait('连接失败')
    assert.equal(await page.$eval('.filter-row input',el=>el.checked),true)
    assert.deepEqual(errors,[])
    fs.writeFileSync(join(root,'data/message-trace/manifest.json'),'broken')
    await click('消息追踪','.log-tabs button')
    await wait('记录可能不完整')
    await click('原始日志')
    await wait('连接失败')
    assert.deepEqual(errors.map(line=>line.split(' ')[0]),['503'])
    assert(errors[0].endsWith('/message-trace/today'))
    console.log('PASS real Vite + isolated Dashboard routes: Chrome 1440 / 1280 / 390 / 360, simulated clipboard, navigation, privacy, metrics, filters, incident acknowledgement, recovery evidence and raw log isolation')
  } catch(error) {
    if (page) {
      console.error(errors,await page.evaluate(()=>document.body.innerText.slice(0,900)))
      await page.screenshot({path:join(artifacts,'failure.png')})
    }
    throw error
  } finally {
    await browser?.close()
    await server?.close()
    fs.rmSync(root,{recursive:true,force:true})
  }
}
if(require.main===module) main().catch(error=>{console.error(error);process.exitCode=1})
module.exports={start}
