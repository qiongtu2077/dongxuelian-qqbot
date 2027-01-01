/** 以仓库内已构建的前端验证终末地工具页。运行 node android-client/tools/station-tools.cjs。 */
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const { once } = require('node:events')
const path = require('node:path')
const puppeteer = require('puppeteer-core')
const { findBrowserExecutable, ROOT } = require('../../scripts/dashboard-smoke/runtime')
const { apiMock, jsonResponse } = require('../../scripts/dashboard-smoke/mock-api')
const { exactRoutes } = require('../../packages/koishi-plugin-dashboard/lib/router')

const assets = path.join(__dirname, '../app/src/main/assets')
const dist = {
  dashboard: path.join(ROOT, 'packages/koishi-plugin-dashboard/frontend/dist'),
  agent: path.join(ROOT, 'packages/agent-console/dist'),
}
const origin = 'https://station.test'
const endpoints = new Set()
let clicks = 0
let checks = 0
let calls = 0
let targets = 0
const sections = {
  'ai-model-api': '.connections .table-scroll td',
  persona: '.persona-panel .grp',
  features: '.feature-card',
  gallery: '.gallery-grid .gallery-card',
  whitelist: '.access-list',
  settings: '.security-forms .devices',
  deploy: '.deploy-options',
  control: '.terminal-summary',
  agent: '.chat-layout',
}

// --- 离线页面和数据 --- //

/** 只使用本地测试响应，所有操作都留在隔离的页面中。 */
function fixture(method, key, searchParams, body) {
  const sampleFile = { path: 'mock-workspace/example.txt', name: 'example.txt', type: 'file', size: 12, mtimeMs: 1 }
  // 补齐常规控制台烟测未用到的工具读数，不把通用应答视为接口成功。
  const reads = {
    '/auth/session': { access: true, admin: true, tools: true, mode: 'device' },
    '/persona-diagnostics': { summary: { totalDocuments: 4, totals: { error: 0, warning: 0, info: 0 }, byType: {} }, documents: [] },
    '/agent/files': { root: 'mock-workspace', files: [sampleFile] },
    '/agent/file': { file: { ...sampleFile, content: '离线预览' } },
    '/agent/plans': { plans: [] },
    '/agent/crons': { crons: [], history: [] },
    '/agent/push-log': { log: [] },
    '/agent/stats': { stats: { total: 4, successRate: 1 } },
    '/agent/queue': { queue: { activeCount: 1, waitingCount: 0 } },
    '/agent/env': { env: [], runtime: { provider: '本地测试', model: '预览' } },
    '/agent/shell-guard': { categories: [], ruleCount: 0 },
  }
  if (method === 'GET' && reads[key]) return jsonResponse({ ok: true, ...reads[key] })
  if (method === 'PUT' && key === '/gallery/style') {
    const item = JSON.parse(apiMock('GET', '/gallery', {}).body)[0]
    return jsonResponse({ ok: true, image: { ...item, id: body.id, foilStyle: body.foilStyle } })
  }
  if (method === 'PUT' && key === '/mobile/policy') {
    assert.ok(Number.isInteger(body.maxDevices))
    return jsonResponse({ ok: true })
  }
  if (method === 'POST' && key === '/agent/file/upload') {
    assert.equal(body.name, 'draft.txt')
    return jsonResponse({ ok: true, file: { ...sampleFile, name: body.name } })
  }
  if (method === 'POST' && key === '/protocol/sl/desktop') return jsonResponse({ ok: true, url: '/dashboard/sl-desktop/' })
  const result = apiMock(method, key, { searchParams, body })
  assert.ok(!result.body.includes(`mocked ${method} ${key}`), `缺少明确数据样本 ${method} ${key}`)
  if (method === 'GET' && ['/gallery', '/commands', '/features'].includes(key)) {
    const item = JSON.parse(result.body)[0]
    const rows = Array.from({ length: 12 }, (_, index) => ({ ...item, id: `test-${index}`, category: `基础${index}` }))
    return jsonResponse(key === '/gallery' ? { ok: true, images: rows } : rows)
  }
  return result
}

/** 用本地 dist 渲染与 APK 一致的两个入口，未列出的请求全部中止。 */
async function route(request, style) {
  const url = new URL(request.url())
  if (url.protocol === 'data:') return request.continue()
  if (url.origin !== origin || request.method() !== 'GET') return request.abort()
  if (url.pathname === '/dashboard/sl-desktop/') return request.respond({ contentType: 'text/html', body: '<main>扫码桌面预览区</main>' })
  if (url.pathname.startsWith('/dashboard/api/')) {
    const pending = request.headers()['x-lian-body']
    // 使用真实 tool-panel.js 暂存请求，本地替身只读取本轮样本；没有原生桥或网络。
    const staged = pending && await request.frame().evaluate(id => window.testBodies.get(id), pending)
    if (pending) assert.equal(staged.path, url.pathname)
    const method = staged ? staged.method : 'GET'
    const key = url.pathname.slice('/dashboard/api'.length)
    // 前端请求必须能命中本地正式路由，样本只提供返回数据，不允许凭空补接口。
    assert.ok(exactRoutes.has(`${method} ${url.pathname}`), `服务端没有注册 ${method} ${url.pathname}`)
    endpoints.add(`${method} ${key}`)
    calls++
    return request.respond(fixture(method, key, url.searchParams, staged?.body))
  }
  const match = /^\/(dashboard|agent)\/(assets\/[\w.-]+|lianlian\.png)?$/.exec(url.pathname)
  if (!match) return request.abort()
  const file = match[2] || 'index.html'
  const data = await fs.readFile(path.join(dist[match[1]], file))
  if (file === 'index.html') {
    const body = data.toString().replace('</head>', `<style>${style}</style></head>`)
    return request.respond({ contentType: 'text/html; charset=utf-8', body })
  }
  const mime = { '.png': 'image/png', '.js': 'text/javascript', '.css': 'text/css' }
  return request.respond({ contentType: mime[path.extname(file)], body: data })
}

// --- 版面及功能验收 --- //

/** 同时检查外层页面和卡片，避免局部溢出落到相邻栏上。 */
async function inspect(page, label, hitTest = false) {
  checks++
  const result = await page.evaluate(async probe => {
    await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const bad = []
    if (document.documentElement.scrollWidth > innerWidth + 1) bad.push('整页横向溢出')
    if (getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() !== '#ffdf21') bad.push('横屏色板未加载')
    for (const el of document.querySelectorAll('.app, .card, .panel, .workspace, .chat-layout, .gallery-toolbar, .composer, dialog[open], .group-detail-dialog, .group-delete-dialog')) {
      if (el.clientWidth && el.scrollWidth > el.clientWidth + 3) bad.push(`${el.className} 溢出 ${el.scrollWidth - el.clientWidth} px`)
    }
    let count = 0
    if (probe) {
      // 仅做坐标命中，不触发按钮；保留原来的所有滚动位置。
      const saved = new Map()
      const surface = document.querySelector('dialog[open], .group-delete-dialog, .group-detail-dialog') || document.body
      const controls = surface.querySelectorAll('button:enabled, a[href], textarea:enabled, select:enabled, input:enabled, summary')
      for (const item of controls) {
        if (!item.getClientRects().length || item.closest('[inert]') || getComputedStyle(item).opacity === '0') continue
        for (let node = item.parentElement; node; node = node.parentElement) {
          if (!saved.has(node)) saved.set(node, [node.scrollLeft, node.scrollTop])
        }
        item.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
        const box = item.getBoundingClientRect()
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
        if (!item.contains(hit)) bad.push(`触摸遮挡 ${item.className || item.tagName} ${(item.innerText || '').slice(0, 13)} → ${hit?.className || hit?.tagName}`)
        count++
      }
      for (const [node, [left, top]] of saved) node.scrollTo({ left, top, behavior: 'instant' })
    }
    return { bad, count }
  }, hitTest)
  targets += result.count
  assert.deepEqual(result.bad, [], `${label} ${result.bad.join('，')}`)
}

/** 走页面真实指针事件，避免直接调用框架的方法绕过遮挡和不可点击状态。 */
async function click(page, selector) {
  const button = await page.waitForSelector(selector, { visible: true })
  await button.scrollIntoView()
  await button.click()
  clicks++
}

/** 仅取消确认弹窗，确保危险动作不会因为重新排版而绕过人工确认。 */
async function cancelDialog(page, selector) {
  const event = once(page, 'dialog', { signal: AbortSignal.timeout(5500) })
  const clicking = click(page, selector)
  const [dialog] = await event
  await dialog.dismiss()
  await clicking
  assert.equal(dialog.type(), 'confirm')
}

/** 逐项切换工作台真实栏目，保证横滑导航能触达尾部。 */
async function checkWorkspace(page, label) {
  await shortScreen(page, '.composer textarea', label)
  await click(page, '.composer .mode-toggle')
  await page.waitForSelector('.mode-toggle.plan')
  await click(page, '.mode-toggle.plan')
  await click(page, '.composer-left .thinking-toggle:nth-of-type(2)')
  await page.type('.composer textarea', 'preview')
  await click(page, '.composer-actions button:enabled')
  await page.waitForSelector('.message.assistant')
  await inspect(page, `${label} 对话`)
  const tabs = await page.$$('#agent-navigation button')
  assert.equal(tabs.length, 13)
  for (const tab of tabs) {
    await tab.click()
    clicks++
    await page.waitForFunction(button => button.getAttribute('aria-current') === 'page', {}, tab)
    const title = await tab.evaluate(el => el.textContent)
    if (title === '人格') {
      await click(page, '.persona-card button:enabled')
      await page.waitForFunction(() => document.body.innerText.includes('人格已更新'))
    }
    if (title === '文件') {
      await click(page, '.file-button')
      await page.waitForSelector('.preview-body')
      await click(page, '.preview-body .secondary')
      await page.waitForFunction(() => window.testDownload === 'example.txt')
      await page.type('.upload-box input', 'draft.txt')
      await page.type('.upload-box textarea', 'mock file')
      await click(page, '.upload-box button')
      await page.waitForFunction(() => window.testEvents.includes('POST /dashboard/api/agent/file/upload'))
    }
    if (title === '运行配置') {
      await click(page, '.setting-grid input[type=checkbox]')
      await click(page, '.panel .row-actions button')
      await page.waitForFunction(() => document.body.innerText.includes('运行配置已保存'))
    }
    await inspect(page, `${label} ${title}`, true)
  }
}

/** 保留输入焦点时模拟键盘挤压，检查正文和操作能否正常滚动与恢复。 */
async function shortScreen(page, selector, label) {
  const size = page.viewport()
  await page.focus(selector)
  await page.setViewport({ ...size, height: 150 })
  await inspect(page, `${label} 键盘`, true)
  assert.ok(await page.$eval(selector, field => {
    field.scrollIntoView({ block: 'center' })
    const rect = field.getBoundingClientRect()
    return rect.top < innerHeight && rect.bottom > 0 && document.activeElement === field
  }), `${label} 键盘下输入焦点丢失或无法滚入视口`)
  await page.setViewport(size)
}

/** 四种能力、导入/管理/删除窗口和用量选择器走真实前端逻辑。 */
async function checkModels(page, label) {
  await click(page, '.page-head .secondary-btn:enabled')
  await page.waitForSelector('.connections tr td')
  await click(page, '.connections .section-head .primary')
  await page.waitForSelector('dialog[open]')
  await inspect(page, `${label} 导入弹窗`, true)
  await shortScreen(page, 'dialog[open] input[type=password]', label)
  await click(page, 'dialog[open] .close')
  await click(page, '.connections tr .actions button:first-child')
  await page.waitForSelector('.connections > .notice.success')
  await click(page, '.connections tr .actions button:nth-child(2)')
  await page.waitForSelector('dialog.wide[open]')
  await inspect(page, `${label} 模型管理`, true)
  await click(page, 'dialog[open] .close')
  await click(page, '.connections tr .actions button:nth-child(3)')
  await page.waitForSelector('dialog[open][aria-labelledby="import-key-title"]')
  await click(page, 'dialog[open] footer button:first-child')
  await click(page, '.connections .actions .danger')
  await click(page, 'dialog[open] footer button:first-child')
  for (const column of ['section-card', 'usage-panel']) {
    for (const index of [2, 3, 4, 1]) {
      const selector = `.${column} .ability-tabs button:nth-child(${index})`
      await click(page, selector)
      await page.waitForSelector(`${selector}.active`)
    }
  }
  const model = await page.$eval('.add-model-row select', select => select.options[1].value)
  await page.select('.add-model-row select', model)
  await click(page, '.add-model-row button:enabled')
  await click(page, '.priority-list li:nth-child(2) button:first-child')
  await click(page, '.priority-list li:first-child button:nth-child(2)')
  await click(page, '.priority-list li:nth-child(2) button:first-child')
  await click(page, '.priority-list li:first-child .danger')
  await click(page, '.section-card .primary-btn')
  await page.waitForSelector('.section-card .notice.success')
  await click(page, '.range-trigger')
  await page.waitForSelector('#usage-date-popover')
  await inspect(page, `${label} 日期选择`)
  await click(page, '.presets button:nth-child(3)')
  await page.waitForSelector('#usage-date-popover', { hidden: true })
  await click(page, '.usage-actions .refresh-btn:enabled')
  await page.waitForSelector('.daily-usage summary')
  await click(page, '.daily-usage summary')
  await inspect(page, `${label} 每日明细`)
}

/** 人格草稿、核心规则编辑和世界观切换均直接操作现有表单。 */
async function checkPersona(page, label) {
  const editor = '.persona-panel > .card:nth-last-child(3)'
  await click(page, '.persona-panel .preset-card .btn-sm')
  await page.waitForFunction(selector => document.querySelector(`${selector} textarea`).value.length > 0, {}, editor)
  await shortScreen(page, `${editor} textarea`, label)
  await click(page, `${editor} .btn-sm`)
  await page.type(`${editor} input:first-of-type`, 'sample')
  await page.type(`${editor} textarea`, 'local test')
  await click(page, `${editor} .btn`)
  await page.waitForFunction(() => document.body.innerText.includes('persona created'))
  await cancelDialog(page, '.persona-panel .card:nth-last-child(4) .grp button:last-child')
  await click(page, '.persona-panel .card:nth-last-child(2) .sb-trigger')
  await click(page, '.persona-panel .card:nth-last-child(2) .sb-opt:nth-child(2)')
  await page.waitForSelector('.persona-panel .sb-menu', { hidden: true })
  await click(page, '.persona-panel .card:nth-last-child(2) .btn:first-child:enabled')
  await page.waitForFunction(() => document.body.innerText.includes('语音配置已保存'))
  await click(page, '.persona-panel > .card:last-child .grp .btn-sm')
  await page.waitForSelector('.persona-panel > .card:last-child input[disabled]')
  await inspect(page, `${label} 世界观编辑`)
  await click(page, '.persona-panel > .card:last-child .btn')
  await page.waitForFunction(() => window.testEvents.includes('PUT /dashboard/api/lores'))
  await page.waitForSelector('.persona-panel > .card:last-child input[disabled]', { hidden: true })
}

/** 仅在本地样本切换协议，验证两种登录窗口和嵌套确认弹窗。 */
async function checkAccount(page, label) {
  await page.waitForSelector('#qq-protocol option[value="sl"]:enabled')
  await page.select('#qq-protocol', 'sl')
  await page.waitForSelector('.sl-login')
  await inspect(page, `${label} SnowLuma`)
  await click(page, '.protocol-switcher button:enabled')
  await page.waitForSelector('.sl-step')
  if (await page.$('.consent-check')) {
    await click(page, '.consent-check input')
    await click(page, '.sl-step .btn:enabled')
  }
  await page.waitForSelector('.sl-step + .sl-step')
  await click(page, '.sl-step .btn:enabled')
  await page.waitForSelector('.sl-login iframe')
  await inspect(page, `${label} 扫码区`)
  assert.ok(await page.$eval('.sl-login iframe', el => el.getBoundingClientRect().width > innerWidth * .75), `${label} 扫码承载区过窄`)
  await click(page, '.sl-step button + button')
  await page.waitForSelector('.sl-login iframe', { hidden: true })
  await page.select('#qq-protocol', 'napcat')
  await click(page, '.protocol-switcher button:enabled')
  await page.waitForSelector('.connection-step')
  const id = String(100000 + page.viewport().width)
  await page.type('#participation-group-id', id)
  await click(page, '.participation-group-editor button:enabled')
  await click(page, `[aria-label="编辑群 ${id}"]`)
  await page.waitForSelector('.group-detail-dialog form')
  await inspect(page, `${label} 群详情`, true)
  await shortScreen(page, '.group-detail-field input', label)
  await page.select('.group-detail-options select', '测试人格')
  await click(page, '.group-detail-footer button[type=submit]')
  await page.waitForFunction(() => document.body.innerText.includes('群详情已保存'))
  await click(page, '.group-detail-danger button')
  await inspect(page, `${label} 移出确认`)
  await click(page, '.group-delete-actions button:first-child')
  await click(page, '.group-detail-head button')
  await page.waitForSelector('.group-detail-backdrop', { hidden: true })
  await page.type('#jm-allowlist-account', id)
  await click(page, '.jm-allowlist-editor button:enabled')
  await cancelDialog(page, `.jm-allowlist-row button[aria-label="删除 ${id}"]`)
}

/** 在真实 Vue 组件上检查弹窗、独立滚动、图集预览和部署方式切换。 */
async function checkTool(page, key, label) {
  if (key === 'ai-model-api') await checkModels(page, label)
  else if (key === 'persona') await checkPersona(page, label)
  else if (key === 'features') {
    const [left, right] = await page.$$('.directory-page > section')
    await left.evaluate(el => { el.scrollTop = 120 })
    assert.ok(await left.evaluate(el => el.scrollTop > 0), `${label} 功能列表无法独立滚动`)
    assert.equal(await right.evaluate(el => el.scrollTop), 0)
    await click(page, '.feature-card:nth-child(4) button')
    await page.waitForSelector('.feature-card.expanded')
    await page.type('.search-field input', '/help')
    await page.waitForSelector('.feature-card', { hidden: true })
    assert.ok(await page.$('.command-groups'))
    await shortScreen(page, '.search-field input', label)
  } else if (key === 'whitelist') {
    await click(page, '.whitelist-toolbar button:enabled')
    await cancelDialog(page, '.access-list .grp .btn-danger')
    await page.type('.access-list .access-add input', '108692')
    await click(page, '.access-list .access-add button.btn-primary')
    await page.waitForFunction(() => document.body.innerText.includes('已添加'))
    await click(page, '.mixed-list .sb-trigger')
    await click(page, '.mixed-list .sb-opt:last-child')
    await page.type('.whitelist-search', '10001')
    await page.waitForFunction(() => document.querySelectorAll('.access-list .grp').length === 2)
    await inspect(page, `${label} 筛选`)
  } else if (key === 'gallery') {
    for (const index of [2, 3, 4, 1]) await click(page, `.gallery-aspect-tabs button:nth-child(${index})`)
    await click(page, '.gallery-remove-toggle')
    await click(page, '.gallery-grid article')
    await page.waitForSelector('.gallery-card.selected')
    await cancelDialog(page, '.gallery-bulk-bar .btn-danger')
    await click(page, '.gallery-bulk-bar .btn-ghost')
    await click(page, '.gallery-grid article')
    await page.waitForSelector('.gallery-preview-dialog')
    await inspect(page, `${label} 图片预览`, true)
    const rects = await page.$$eval('.gallery-preview-card,.gallery-foil-picker', els => els.map(el => el.getBoundingClientRect().toJSON()))
    assert.ok(rects[0].right <= rects[1].left && rects[1].height > 0, `${label} 预览操作遮挡图片`)
    await click(page, '.gallery-foil-picker button:last-child')
    await page.waitForSelector('.gallery-foil-picker button:last-child.active')
    await click(page, '.gallery-preview-close')
    await page.waitForSelector('.gallery-preview-dialog', { hidden: true })
  } else if (key === 'settings') {
    await click(page, '.devices .heading button:enabled')
    await click(page, '.devices .audit summary')
    await page.waitForSelector('.devices .audit[open]')
    await click(page, '.password-eye')
    await page.waitForSelector('.security-forms .password-field input[type=text]')
    await click(page, '.password-eye')
    await shortScreen(page, '.security-forms input[type=password]', label)
    await page.type('.security-forms input[type=password]', 'preview-only')
    await click(page, '.security-forms .card:first-child > button')
    await page.waitForFunction(() => document.body.innerText.includes('password changed'))
    await click(page, '.devices .device-limit button')
    await page.waitForFunction(() => document.body.innerText.includes('设备上限已保存'))
  } else if (key === 'deploy') {
    await click(page, '.deploy-options button:nth-child(2)')
    await page.waitForSelector('.deploy-action-notes')
    await inspect(page, `${label} 远端部署`)
    await click(page, '.deploy-actions .btn:first-child')
    await click(page, '.deploy-actions .btn:nth-child(2)')
    await page.waitForFunction(() => document.body.innerText.includes('deploy config saved'))
    await click(page, '.deploy-actions .btn:nth-child(3)')
    await page.waitForSelector('.remote-preview')
    await inspect(page, `${label} 部署预览`)
    const submit = '.deploy-actions .btn:nth-child(4)'
    await page.waitForSelector(`${submit}:disabled`)
    await click(page, '.remote-confirm input')
    await page.waitForSelector(`${submit}:enabled`)
    await click(page, '.remote-confirm input')
    await page.waitForSelector(`${submit}:disabled`)
  } else if (key === 'control') {
    await checkAccount(page, label)
  } else if (key === 'agent') await checkWorkspace(page, label)
}

/** 工具区高度已扣除原生标题栏，分别模拟正常尺寸、放大和缩小。 */
async function checkViewport(browser, css, bridge, width, height, ui, split, font) {
  const page = await browser.newPage()
  const errors = []
  // 移动版 Chromium 使用文字调整比例模拟 WebSettings.textZoom，UI 缩放仍走原样式。
  const style = `:root{--station-ui:${ui};--station-split:${split}%;-webkit-text-size-adjust:${font}%}${css}`
  page.setDefaultTimeout(5500)
  await page.setViewport({ width, height, isMobile: true, hasTouch: true, isLandscape: true })
  await page.setRequestInterception(true)
  page.on('request', request => route(request, style).catch(error => { errors.push(error.message); return request.abort() }))
  page.on('pageerror', error => errors.push(error.message))
  page.on('requestfailed', request => {
    if (request.failure()?.errorText !== 'net::ERR_ABORTED') errors.push(`${request.failure()?.errorText} ${request.url()}`)
  })
  page.on('response', response => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`) })
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('dashboard_theme', 'graphite-blue')
    window.testBodies = new Map()
    window.testEvents = []
    window.LianPanel = {
      /** 不接触真实设备，保留请求方法、路径和测试表单。 */
      stage(method, resource, text) {
        const id = crypto.randomUUID()
        window.testBodies.set(id, { method, path: resource, body: text ? JSON.parse(text) : null })
        window.testEvents.push(`${method} ${resource}`)
        return id
      },
      /** 在请求结束后清理当前样本。 */
      discard(id) { window.testBodies.delete(id) },
      /** 下载测试只检查文件选择器收到的名称。 */
      download(name) { window.testDownload = name },
    }
  })
  await page.evaluateOnNewDocument(bridge)
  try {
    for (const [key, selector] of Object.entries(sections)) {
      const url = key === 'agent' ? `${origin}/agent/` : `${origin}/dashboard/#section=${key}`
      await page.goto(url, { waitUntil: 'load' })
      const label = `${width}×${height} ${key}`
      try {
        await page.waitForSelector(selector)
        await inspect(page, label, true)
        await checkTool(page, key, label)
        await page.waitForFunction(() => window.testBodies.size === 0)
        assert.deepEqual(errors, [], label)
      } catch (error) {
        throw new Error(`${label} ${errors.join('，')}`, { cause: error })
      }
    }
    console.log(`${width}×${height} / UI ${Math.round(ui * 100)}% / 字体 ${font}% / 分栏 ${split}，9 个入口和工作台 13 个栏目通过`)
  } finally {
    await page.close()
  }
}

/** 独立浏览器进程只读取本机资源，结束后关闭。 */
async function main() {
  const css = await fs.readFile(path.join(assets, 'station-tools.css'), 'utf8')
  const bridge = await fs.readFile(path.join(assets, 'tool-panel.js'), 'utf8')
  const browser = await puppeteer.launch({ headless: true, executablePath: findBrowserExecutable(), args: ['--disable-background-networking'] })
  try {
    for (const settings of [[780, 310, 1, 0, 100], [640, 255, 1.15, 10, 130], [960, 395, .9, -10, 85]]) {
      await checkViewport(browser, css, bridge, ...settings)
    }
    console.log(`布局检查 ${checks} 次，命中测试 ${targets} 次，主动点击 ${clicks} 次，离线请求 ${calls} 次，覆盖 ${endpoints.size} 个方法与路径组合`)
  } finally {
    await browser.close()
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
