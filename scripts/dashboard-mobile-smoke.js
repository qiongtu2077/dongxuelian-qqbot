'use strict'
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {join}=require('node:path')
const {tmpdir}=require('node:os')
const {createHash,generateKeyPairSync,sign}=require('node:crypto')
const puppeteer=require('puppeteer-core')
const {ROOT,findBrowserExecutable}=require('./dashboard-smoke/runtime')
const {start}=require('./dashboard-log-smoke')
const output=join(ROOT,'tmp/workspace/device-manager')

// 通过独立的本地解码器还原浏览器像素，不从二维码绘制代码反推内容。
async function verifyPairingPixels(page,expected) {
  const decode=require('jsqr')
  const sharp=require('sharp')
  const png=await (await page.$('.pairing-code svg')).screenshot()
  const {data,info}=await sharp(png).ensureAlpha().raw().toBuffer({resolveWithObject:true})
  const decoded=decode(new Uint8ClampedArray(data),info.width,info.height)
  assert(decoded && decoded.data===expected,'二维码未能完整还原配对信息')
}

// 以临时数据目录和签名密钥走查设备界面，不接入真实服务或系统剪贴板。
async function main(){
  fs.mkdirSync(output,{recursive:true})
  const root=fs.mkdtempSync(join(tmpdir(),'lian-device-ui-'))
  let vite,browser,page
  const errors=[]
  try {
    vite=await start(root)
    const origin='http://127.0.0.1:'+vite.httpServer.address().port
    browser=await puppeteer.launch({executablePath:findBrowserExecutable(),headless:true})
    page=await browser.newPage()
    await page.setViewport({width:1280,height:950})
    await page.evaluateOnNewDocument(()=>{
      localStorage.setItem('dashboard_deploy_guide_skipped','true')
      localStorage.setItem('dashboard_active_tab','deploy')
      localStorage.setItem('dashboard_theme','light')
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copiedPairing=text}}})
    })
    page.on('pageerror',error=>errors.push(error.message))
    page.on('response',res=>{if(res.status()>=400&&res.url().includes('/dashboard/api/'))errors.push(res.url())})
    page.setDefaultTimeout(15000)
    const wait=text=>page.waitForFunction(text=>document.body.innerText.includes(text),{},text)
    // 只点击当前设备面板中具有对应文案的按钮。
    async function click(text){
      const handle=await page.evaluateHandle(text=>Array.from(document.querySelectorAll('.devices button')).find(el=>el.textContent.includes(text)),text)
      assert(handle.asElement(),text)
      await handle.asElement().click();await handle.dispose()
    }
    const fit=async()=>assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    // 手机入口优先于本机上次栏目，进入后地址栏不保留片段。
    await page.goto(origin+'/dashboard/#section=settings',{waitUntil:'networkidle0'})
    await wait('设备与连接')
    assert.equal(page.url(),origin+'/dashboard/')
    await page.click('.pairing-section summary')
    await wait('当前完整指纹')
    await page.type('.pairing-form input[type=url]','https://192.0.2.25:8443/dashboard/')
    await click('生成十分钟配对码')
    await page.waitForSelector('.pairing-code svg')
    const matrix=await page.$eval('.pairing-code svg',el=>({size:el.viewBox.baseVal.width,d:el.querySelector('path').getAttribute('d')}))
    assert(matrix.size>=29 && matrix.d.length>10000)
    const value=await page.$eval('.pairing-code textarea',el=>el.value)
    const pair=JSON.parse(value)
    await click('复制配对信息')
    assert(await page.evaluate(expected=>window.copiedPairing===expected,value),'复制的配对信息不完整')
    assert.equal(pair.address,'https://192.0.2.25:8443')
    assert.match(pair.code,/^[a-zA-Z0-9_-]{43}$/)
    assert.equal(await page.$eval('.fingerprint',el=>el.textContent.replace(/\s/g,'')),pair.fingerprint)
    assert.equal(await page.evaluate(code=>Object.values(localStorage).some(text=>text.includes(code)),pair.code),false)
    await fit()
    if(process.argv.includes('--decode-qr')) await verifyPairingPixels(page,value)
    await page.screenshot({path:join(output,'pairing-desktop.png'),fullPage:true})
    await page.setViewport({width:390,height:844})
    await fit()
    await page.screenshot({path:join(output,'pairing-mobile.png'),fullPage:true})
    await (await page.$('.pairing-code svg')).screenshot({path:join(output,'qr.png')})
    if(process.argv.includes('--decode-qr')) {
      await verifyPairingPixels(page,value)
      console.log('PASS 1280px and 390px rendered QR decoded locally, matched clipboard and pairing JSON')
    }
    const {pairDevice}=require('../packages/koishi-plugin-dashboard/lib/mobile-auth')
    const key=generateKeyPairSync('ec',{namedCurve:'prime256v1'})
    const publicKey=key.publicKey.export({type:'spki',format:'der'}).toString('base64')
    const deviceId=createHash('sha256').update(publicKey).digest('hex')
    const signature=sign('sha256',Buffer.from(JSON.stringify([1,'lianboard','pair',pair.instanceId,pair.pairingId,pair.expiresAt,pair.fingerprint,deviceId,pair.code])),key.privateKey).toString('base64')
    const bound=pairDevice({...pair,publicKey,signature,confirmFingerprint:true,name:'模拟手机 A',version:'2.0'},'192.0.2.10')
    assert.equal(bound.deviceId,deviceId)
    await click('刷新设备')
    await wait('模拟手机 A')
    await page.waitForFunction(()=>!document.querySelector('.pairing-code'))
    await page.screenshot({path:join(output,'paired-mobile.png'),fullPage:true})
    page.once('dialog',dialog=>dialog.dismiss())
    await click('撤销设备')
    assert.equal(require('../packages/koishi-plugin-dashboard/lib/mobile-state').readMobileRegistry().devices[0].revokedAt,undefined)
    page.once('dialog',dialog=>dialog.accept())
    await click('撤销设备')
    await wait('已撤销')
    assert(require('../packages/koishi-plugin-dashboard/lib/mobile-state').readMobileRegistry().devices[0].revokedAt)
    await click('生成十分钟配对码')
    await page.waitForSelector('.pairing-code')
    await click('取消待用码')
    await page.waitForFunction(()=>!document.querySelector('.pairing-code'))
    await click('生成十分钟配对码')
    await page.waitForSelector('.pairing-code')
    const another=await browser.newPage()
    await page.waitForFunction(()=>document.hidden)
    await page.bringToFront()
    await page.waitForFunction(()=>!document.querySelector('.pairing-code'))
    await another.close()
    await fit()
    // 复用当前标签页时也只允许已登记栏目，外部地址不能成为跳转目标。
    await page.evaluate(()=>{location.hash='section=logs'})
    await page.waitForFunction(()=>document.querySelector('.active-view-label')?.textContent==='日志中心' && !location.hash)
    await page.evaluate(()=>new Promise(resolve=>{
      window.addEventListener('hashchange',()=>resolve(),{once:true})
      location.hash='section=https://invalid.example'
    }))
    assert.equal(new URL(page.url()).origin,origin)
    assert.equal(await page.$eval('.active-view-label',el=>el.textContent),'日志中心')
    assert.deepEqual(errors,[])
    console.log('PASS real device UI: local QR, full fingerprint, signed binding, immediate list update, cancel/revoke confirmation, secret hiding, 390px layout and allowlisted section links')
  } catch(error){
    if(page) console.error(errors,'设备页面检查未通过，省略可能含凭据的页面内容')
    throw error
  } finally {await browser?.close();await vite?.close();fs.rmSync(root,{recursive:true,force:true})}
}
main().catch(error=>{console.error(error);process.exitCode=1})
