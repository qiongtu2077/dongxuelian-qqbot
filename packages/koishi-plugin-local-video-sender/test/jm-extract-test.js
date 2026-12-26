const fs = require('fs')
const fsp = require('fs/promises')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const assert = require('assert')
const { fileURLToPath } = require('url')

const LIB_DIR = path.resolve(__dirname, '..', 'lib')
const PLUGIN_PATH = path.join(LIB_DIR, 'index.js')
const allowlist = require(path.join(LIB_DIR, 'jm-allowlist.js'))
const apiClient = require(path.join(LIB_DIR, 'jm-api-client.js'))
const pageImage = require(path.join(LIB_DIR, 'jm-page-image.js'))
const pdfWriter = require(path.join(LIB_DIR, 'jm-pdf-writer.js'))
const jmExtract = require(path.join(LIB_DIR, 'jm-extract.js'))
const sharp = require('sharp')

const API_TOKEN_SECRET = '185Hcomic3PAPP7R'
const SCRAMBLE_TOKEN_SECRET = '18comicAPPContent'
const DATA_SECRET = '185Hcomic3PAPP7R'

let passed = 0
let failed = 0

function section(title) {
  console.log(`\n=== jm-extract: ${title} ===`)
}

function check(label, ok, detail = '') {
  if (ok) {
    passed += 1
    console.log(`  OK   ${label}`)
  } else {
    failed += 1
    console.log(`  FAIL ${label}${detail ? ': ' + detail : ''}`)
  }
}

function md5(text) {
  return crypto.createHash('md5').update(text, 'utf8').digest('hex')
}

// 按禁漫接口格式加密响应，密钥由请求时间戳派生。
function encryptPayload(value, ts) {
  const cipher = crypto.createCipheriv('aes-256-ecb', Buffer.from(md5(`${ts}${DATA_SECRET}`), 'utf8'), null)
  return Buffer.concat([cipher.update(Buffer.from(JSON.stringify(value), 'utf8')), cipher.final()]).toString('base64')
}

// 构造仅供客户端使用的最小响应对象，文本与二进制读取返回同一份内容。
function makeResponse(status, body, headers = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  const bytes = Buffer.from(text, 'utf8')
  return {
    status,
    headers: { get: name => headers[name.toLowerCase()] ?? null, getSetCookie: () => headers['set-cookie'] ? [headers['set-cookie']] : [] },
    text: async () => text,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  }
}

// 真实响应流覆盖原图落盘和重试时覆盖临时文件的路径。
function makeImageResponse(bytes, contentType = 'image/webp') {
  return new Response(bytes, { headers: { 'content-type': contentType } })
}

// 构造记录请求的禁漫接口替身，可指定返回残缺章节的域名。
function createFakeApi(options = {}) {
  const albums = options.albums || {}
  const chapters = options.chapters || {}
  const imageBytes = options.imageBytes || Buffer.from('image')
  const incompleteHosts = new Set(options.incompleteHosts || [])
  const requests = []
  async function fetchImpl(url, init) {
    const parsed = new URL(url)
    const headers = init.headers
    const ts = String(headers.tokenparam || '').split(',')[0]
    requests.push({ host: parsed.host, pathname: parsed.pathname, headers })
    if (parsed.pathname === '/setting') return makeResponse(200, { code: 200, data: encryptPayload({ img_host: 'https://img.test', jm3_version: '2.1.14' }, ts) }, { 'set-cookie': 'AVS=abc; Path=/; HttpOnly' })
    if (parsed.pathname === '/album') {
      const album = albums[parsed.searchParams.get('id')]
      return makeResponse(200, { code: 200, data: encryptPayload(album || [], ts) })
    }
    if (parsed.pathname === '/chapter') {
      const id = parsed.searchParams.get('id')
      // 接口对不存在的章节返回空数组，对存在的章节才返回带标题的对象。
      if (!Object.prototype.hasOwnProperty.call(chapters, id)) return makeResponse(200, { code: 200, data: encryptPayload([], ts) })
      const images = incompleteHosts.has(parsed.host) ? [] : chapters[id]
      return makeResponse(200, { code: 200, data: encryptPayload({ id, name: '章节', images }, ts) })
    }
    if (parsed.pathname === '/chapter_view_template') return makeResponse(200, `<html>var scramble_id = ${options.scrambleId || '220980'};</html>`)
    if (parsed.pathname.startsWith('/media/photos/')) return makeImageResponse(imageBytes, parsed.host.startsWith('bad.') ? 'text/html' : 'image/webp')
    return makeResponse(404, 'not found')
  }
  return { fetchImpl, requests }
}

// 生成按行带编码颜色的合成图片，用于验证条带还原后的行顺序。
function makeBandRows(width, height, bands) {
  const out = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y += 1) {
    const band = Math.floor(y * bands / height)
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 3
      out[index] = band * 40
      out[index + 1] = 255 - band * 40
      out[index + 2] = (band * 90) % 256
    }
  }
  return out
}

// 按还原算法的逆过程打乱条带，得到与禁漫图片一致的输入。
function scrambleRows(clean, width, height, channels, strips) {
  const out = Buffer.alloc(clean.length)
  const move = Math.floor(height / strips)
  const over = height % strips
  for (let index = 0; index < strips; index += 1) {
    const ySrc = height - move * (index + 1) - over
    let yDst = move * index
    const rows = index === 0 ? move + over : move
    if (index !== 0) yDst += over
    clean.copy(out, ySrc * width * channels, yDst * width * channels, (yDst + rows) * width * channels)
  }
  return out
}

function makeSession(overrides = {}) {
  return {
    userId: '10001',
    channelId: 'private:10001',
    isDirect: true,
    guildId: undefined,
    content: '',
    sent: [],
    async send(message) { this.sent.push(message); return message },
    ...overrides,
  }
}

function makeLogger() {
  const logs = []
  const push = (level, args) => logs.push({ level, text: args.map(String).join(' ') })
  return { logs, info: (...args) => push('info', args), warn: (...args) => push('warn', args) }
}

async function testTriggerAndAllowlist(tmpRoot) {
  section('trigger and allowlist')
  check('jm + 5 digits', jmExtract.parseJmTrigger('jm12345') === '12345')
  check('jm + 6 digits', jmExtract.parseJmTrigger('jm123456') === '123456')
  check('JM + 7 digits', jmExtract.parseJmTrigger('JM7654321') === '7654321')
  check('outer whitespace tolerated', jmExtract.parseJmTrigger('  jm1234567 \n') === '1234567')
  for (const bad of ['jm', 'jm1234', 'jm12345678', 'jm 123456', 'JM  123456', 'jm\t123456', 'jm-123456', 'jm:123456', 'jm_123456', 'jm.123456', 'jm+123456', 'ｊｍ123456', 'jm123456 extra', 'hello jm123456', 'jm123456abc', 'jm123456\n再问一下', 'xjm123456', 'jm１２３４５６', '']) {
    check(`not a trigger: ${JSON.stringify(bad)}`, jmExtract.parseJmTrigger(bad) === '')
  }
  check('private session accepted', jmExtract.isJmPrivateSession({ isDirect: true, channelId: 'private:1' }) && jmExtract.isJmPrivateSession({ channelId: 'private:1' }))
  check('group session rejected', !jmExtract.isJmPrivateSession({ isDirect: false, guildId: '10001', channelId: '10001' }))
  check('direct session with guild rejected', !jmExtract.isJmPrivateSession({ isDirect: true, guildId: '10001' }))

  const allowFile = allowlist.getJmAllowlistFile()
  check('allowlist file lives in data dir', allowFile === path.join(tmpRoot, 'data', 'jm-private-allowlist.json'), allowFile)
  check('missing file means empty list', allowlist.readJmExtraAccounts().length === 0)
  check('no account is allowed without a list', !allowlist.isJmExtractionAllowed('10001') && !allowlist.isJmExtractionAllowed(10001))
  check('empty id denied', !allowlist.isJmExtractionAllowed('') && !allowlist.isJmExtractionAllowed(undefined))
  fs.mkdirSync(path.dirname(allowFile), { recursive: true })
  fs.writeFileSync(allowFile, JSON.stringify({ version: 1, accounts: ['10001', '20002', '10001'] }))
  check('listed account allowed', allowlist.isJmExtractionAllowed('10001') && allowlist.isJmExtractionAllowed(20002))
  check('unlisted account denied', !allowlist.isJmExtractionAllowed('30003'))
  check('duplicates removed', JSON.stringify(allowlist.readJmExtraAccounts()) === '["10001","20002"]')
  fs.writeFileSync(allowFile, JSON.stringify({ version: 1, accounts: ['30003'] }))
  check('list reloads after dashboard write', allowlist.isJmExtractionAllowed('30003') && !allowlist.isJmExtractionAllowed('10001'))
  fs.writeFileSync(allowFile, '{ not json')
  assert.throws(() => allowlist.readJmExtraAccounts())
  assert.throws(() => allowlist.isJmExtractionAllowed('30003'))
  check('corrupt file rejects every listed account', true)
  let rejected = 0
  for (const bad of [null, [], 'x', { version: 2, accounts: [] }, { version: 1, accounts: 'x' }, { version: 1, accounts: ['0123'] }, { version: 1, accounts: [123] }, { version: 1, accounts: ['1234'] }, { version: 1, accounts: ['1234567890123'] }, { version: 1, accounts: new Array(201).fill('10001') }]) {
    try { allowlist.validateJmAccounts(bad) } catch { rejected += 1 }
  }
  check('invalid allowlist contents rejected', rejected === 10, String(rejected))
  fs.rmSync(allowFile)
}

async function testPageImage() {
  section('page image')
  check('strip count matches live API sample', pageImage.getJmStripCount(220980, 1495881, '00001.webp') === 14 && pageImage.getJmStripCount(220980, 1495881, '00003.webp') === 10)
  check('photo older than scramble id is not split', pageImage.getJmStripCount(220980, 100000, '00001.webp') === 0)
  check('photo before 268850 splits into ten', pageImage.getJmStripCount(220980, 250000, '00001.webp') === 10)
  const digest = name => crypto.createHash('md5').update(name).digest('hex').charCodeAt(31)
  check('photo before 421926 uses modulus ten', pageImage.getJmStripCount(220980, 400000, '00001.webp') === (digest('40000000001') % 10) * 2 + 2)
  check('photo since 421926 uses modulus eight', pageImage.getJmStripCount(220980, 500000, '00001.webp') === (digest('50000000001') % 8) * 2 + 2)

  for (const [width, height, strips] of [[5, 13, 4], [8, 60, 3], [4, 31, 7], [6, 15, 14], [3, 29, 2]]) {
    const clean = makeBandRows(width, height, strips)
    const restored = pageImage.descrambleJmRows(scrambleRows(clean, width, height, 3, strips), width, height, 3, strips)
    check(`rows restored ${width}x${height} strips=${strips}`, restored.equals(clean))
  }
  const clean = makeBandRows(6, 12, 3)
  check('zero strips returns source', pageImage.descrambleJmRows(clean, 6, 12, 3, 0) === clean)
  check('strip count not below height returns source', pageImage.descrambleJmRows(scrambleRows(clean, 6, 12, 3, 3), 6, 12, 3, 12).length === clean.length)

  const width = 40
  const height = 60
  const bands = 3
  const cleanPage = makeBandRows(width, height, bands)
  const scrambled = await sharp(scrambleRows(cleanPage, width, height, 3, bands), { raw: { width, height, channels: 3 } }).webp({ lossless: true }).toBuffer()
  const rendered = await pageImage.renderJmPage(scrambled, bands)
  const decoded = await sharp(rendered.data).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  check('rendered page keeps size', rendered.width === width && rendered.height === height && decoded.info.channels === 3)
  const sample = (image, y) => { const index = (y * width + Math.floor(width / 2)) * 3; return [image[index], image[index + 1], image[index + 2]] }
  const near = (actual, expected) => actual.every((value, index) => Math.abs(value - expected[index]) <= 12)
  check('bands restored to original order', [10, 30, 50].every(y => near(sample(decoded.data, y), sample(cleanPage, y))))
  const direct = await sharp(scrambled).removeAlpha().raw().toBuffer()
  check('scrambled input alone has wrong order', ![10, 30, 50].every(y => near(sample(direct, y), sample(cleanPage, y))))
  const grey = await sharp({ create: { width: 20, height: 20, channels: 3, background: { r: 128, g: 128, b: 128 } } }).greyscale().png().toBuffer()
  const greyPage = await pageImage.renderJmPage(grey, 0)
  const tall = await sharp({ create: { width: 8, height: 3300, channels: 3, background: '#123456' } }).png().toBuffer()
  check('large page retains original dimensions', (await pageImage.renderJmPage(tall, 0)).height === 3300)
  check('grayscale page renders as RGB JPEG', greyPage.width === 20 && greyPage.height === 20 && (await sharp(greyPage.data).metadata()).channels === 3)
}

// --- 整份文件的大小边界 --- //

// 核对 PDF 页对象、实际字节数和收尾结构的大小限制。
async function testPdfWriter(tmpRoot) {
  section('pdf writer')
  const pdfPath = path.join(tmpRoot, 'test.pdf')
  const pages = []
  for (let index = 0; index < 3; index += 1) {
    pages.push(await sharp({ create: { width: 8 + index, height: 6, channels: 3, background: { r: index * 80, g: 0, b: 0 } } }).jpeg().toBuffer({ resolveWithObject: true }))
  }
  const writer = await pdfWriter.createJmPdfWriter(pdfPath)
  for (const page of pages) await writer.addPage({ data: page.data, width: page.info.width, height: page.info.height })
  const summary = await writer.finish()
  check('finish reports pages and bytes', summary.pages === 3 && summary.bytes === fs.statSync(pdfPath).size)
  const pdf = fs.readFileSync(pdfPath, 'latin1')
  check('pdf header and trailer', pdf.startsWith('%PDF-1.4\n%') && pdf.endsWith('%%EOF\n'))
  const xrefMatch = pdf.match(/startxref\n(\d+)\n%%EOF\n$/)
  const xrefOffset = Number(xrefMatch ? xrefMatch[1] : -1)
  check('xref table located at startxref', pdf.slice(xrefOffset, xrefOffset + 10) === 'xref\n0 12\n', JSON.stringify(pdf.slice(xrefOffset, xrefOffset + 10)))
  let aligned = 0
  for (let number = 1; number <= 11; number += 1) {
    const entry = pdf.slice(xrefOffset + 10 + number * 20, xrefOffset + 10 + number * 20 + 20)
    const objectOffset = Number(entry.slice(0, 10))
    if (pdf.slice(objectOffset, objectOffset + 20).startsWith(`${number} 0 obj`)) aligned += 1
  }
  check('every xref entry points at its object', aligned === 11, String(aligned))
  check('page tree lists three pages', pdf.includes('/Type /Pages /Kids [5 0 R 8 0 R 11 0 R] /Count 3 >>'))
  const parsed = await require('pdf-parse')(fs.readFileSync(pdfPath))
  check('pdf-parse reads three pages', parsed.numpages === 3)
  await assert.rejects(writer.addPage({ data: pages[0].data, width: 8, height: 6 }), /已关闭/)
  const empty = await pdfWriter.createJmPdfWriter(path.join(tmpRoot, 'empty.pdf'))
  await assert.rejects(empty.finish(), /没有任何页面/)
  await empty.close()
  await empty.close()
  check('empty writer rejects finish and tolerates close', true)
  check('production PDF limit is 500 MB', pdfWriter.JM_MAX_PDF_BYTES === 500_000_000
    && jmExtract.describeJmError(new pdfWriter.JmPdfSizeError(pdfWriter.JM_MAX_PDF_BYTES)).includes('500 MB'))
  // 使用同一份 PDF 的真实长度缩小边界，验证刚好写满和仅尾部多一字节。
  for (const cap of [summary.bytes, summary.bytes - 1]) {
    const dest = path.join(tmpRoot, `boundary-${cap}.pdf`)
    const bounded = await pdfWriter.createJmPdfWriter(dest, cap)
    for (const page of pages) await bounded.addPage({ data: page.data, width: page.info.width, height: page.info.height })
    if (cap === summary.bytes) {
      check('PDF exactly at limit succeeds', (await bounded.finish()).bytes === cap)
    } else {
      await assert.rejects(bounded.finish(), pdfWriter.JmPdfSizeError)
      await bounded.close()
      check('PDF trailer cannot exceed limit by one byte', fs.statSync(dest).size <= cap)
    }
  }
}

// --- 接口与整本提取 --- //

// 校验接口解析、图床响应、域名切换与取消。
async function testApiClient(tmpRoot) {
  section('api client')
  const album = { id: '123456', name: ' 测试本子 ', series_id: '123456', series: [{ id: '123456', sort: '2' }, { id: '123457', sort: '1' }, { id: '123457', sort: '1' }] }
  const api = createFakeApi({ albums: { 123456: album }, chapters: { 123456: ['00001.webp'], 123457: ['00001.webp', '00002.webp'] }, imageBytes: Buffer.from('imgdata') })
  const client = apiClient.createJmClient({ fetchImpl: api.fetchImpl, apiDomains: ['a.test', 'b.test', 'c.test'], imageDomains: ['img.test', 'img2.test'], sleep: async () => {} })
  const info = await client.getAlbum('123456')
  check('album parsed and chapters ordered', info.id === '123456' && info.name === '测试本子' && info.seriesId === '123456' && JSON.stringify(info.chapters) === JSON.stringify([{ id: '123457', sort: 1 }, { id: '123456', sort: 2 }]))
  const setting = api.requests.find(item => item.pathname === '/setting')
  const albumRequest = api.requests.find(item => item.pathname === '/album')
  const ts = String(albumRequest.headers.tokenparam).split(',')[0]
  check('token signs request timestamp', albumRequest.headers.token === md5(`${ts}${API_TOKEN_SECRET}`) && albumRequest.headers.tokenparam === `${ts},2.1.14`)
  check('setting cookie reused by album request', albumRequest.headers.cookie === 'AVS=abc')
  check('setting requested once per session', api.requests.filter(item => item.pathname === '/setting').length === 1 && setting.host === 'a.test')

  const images = await client.getChapterImages('123457')
  check('chapter images returned', JSON.stringify(images) === JSON.stringify(['00001.webp', '00002.webp']))
  const scrambleId = await client.getScrambleId('123457')
  const scrambleRequest = api.requests.find(item => item.pathname === '/chapter_view_template')
  const scrambleTs = String(scrambleRequest.headers.tokenparam).split(',')[0]
  check('scramble endpoint uses its own secret', scrambleRequest.headers.token === md5(`${scrambleTs}${SCRAMBLE_TOKEN_SECRET}`))
  check('scramble id parsed', scrambleId === '220980')
  const bytes = await client.downloadImage('123457', '00001.webp')
  check('image downloaded from setting host first', bytes.toString() === 'imgdata' && api.requests.filter(item => item.pathname === '/media/photos/123457/00001.webp').some(item => item.host === 'img.test'))
  // 流式读取超过旧单图上限的原图，复用同一块内存生成模拟数据。
  const chunk = Buffer.alloc(1024 * 1024)
  const large = apiClient.createJmClient({ apiDomains: ['a.test'], fetchImpl: async (url, init) => {
    if (new URL(url).pathname === '/setting') return api.fetchImpl(url, init)
    let remaining = 31
    return new Response(new ReadableStream({
      pull(controller) { if (remaining-- > 0) controller.enqueue(chunk); else controller.close() },
    }), { headers: { 'content-type': 'image/webp' } })
  } })
  const filePath = path.join(tmpRoot, 'large.img')
  await large.downloadImage('123457', 'large.webp', undefined, { filePath, attempt: 0 })
  check('original over 30 MiB streams to disk', fs.statSync(filePath).size === 31 * chunk.length)
  await assert.rejects(client.downloadImage('123457', '../secret'), /图片文件名无效/)
  await assert.rejects(client.getAlbum('12'), /编号格式无效/)
  check('invalid ids rejected before any request', true)

  const flaky = createFakeApi({ albums: { 123456: album }, chapters: { 123456: ['00001.webp', '00002.webp'] }, incompleteHosts: ['a.test', 'b.test'] })
  const flakyClient = apiClient.createJmClient({ fetchImpl: flaky.fetchImpl, apiDomains: ['a.test', 'b.test', 'c.test'], sleep: async () => {} })
  const recovered = await flakyClient.getChapterImages('123456')
  const chapterHosts = flaky.requests.filter(item => item.pathname === '/chapter').map(item => item.host)
  check('incomplete chapter rotates domains', recovered.length === 2 && new Set(chapterHosts).size === 3 && chapterHosts[chapterHosts.length - 1] === 'c.test', JSON.stringify(chapterHosts))
  const allIncomplete = createFakeApi({ chapters: { 123456: ['00001.webp'] }, incompleteHosts: ['a.test', 'b.test', 'c.test'] })
  await assert.rejects(apiClient.createJmClient({ fetchImpl: allIncomplete.fetchImpl, apiDomains: ['a.test', 'b.test', 'c.test'], sleep: async () => {} }).getChapterImages('123456'), error => error.code === 'invalid')
  check('incomplete data on every domain fails', true)
  const invalidPage = createFakeApi({ chapters: { 123456: ['00001.webp', '../invalid', '00003.webp'] } })
  await assert.rejects(apiClient.createJmClient({ fetchImpl: invalidPage.fetchImpl, apiDomains: ['a.test'] }).getChapterImages('123456'), error => error.code === 'invalid')
  check('invalid page names cannot silently shorten a chapter', true)

  const missing = createFakeApi({})
  const missingClient = apiClient.createJmClient({ fetchImpl: missing.fetchImpl, apiDomains: ['a.test', 'b.test'], sleep: async () => {} })
  await assert.rejects(missingClient.getAlbum('999999'), error => error.code === 'not-found')
  check('missing album stops after one attempt', missing.requests.filter(item => item.pathname === '/album').length === 1)
  await assert.rejects(missingClient.getChapterImages('999999'), error => error.code === 'not-found')

  const failing = { async fetchImpl(url, init) { const parsed = new URL(url); return parsed.pathname === '/setting' ? createFakeApi().fetchImpl(url, init) : makeResponse(403, '') } }
  const failingClient = apiClient.createJmClient({ fetchImpl: failing.fetchImpl, apiDomains: ['a.test', 'b.test'], sleep: async () => {} })
  await assert.rejects(failingClient.getAlbum('123456'), error => error.code === 'blocked')
  const unavailable = { async fetchImpl(url, init) { const parsed = new URL(url); return parsed.pathname === '/setting' ? createFakeApi().fetchImpl(url, init) : makeResponse(500, '') } }
  await assert.rejects(apiClient.createJmClient({ fetchImpl: unavailable.fetchImpl, apiDomains: ['a.test', 'b.test'], sleep: async () => {} }).getAlbum('123456'), error => error.code === 'unavailable')
  const offline = { async fetchImpl() { throw new Error('connection reset') } }
  await assert.rejects(apiClient.createJmClient({ fetchImpl: offline.fetchImpl, apiDomains: ['a.test'], sleep: async () => {} }).getAlbum('123456'), error => error.code === 'unavailable' && /connection reset/.test(error.message))
  check('http, auth and network failures map to error codes', true)

  const controller = new AbortController()
  controller.abort()
  const abortApi = createFakeApi({})
  const abortAware = { async fetchImpl(url, init) { if (init.signal.aborted) throw init.signal.reason; return new URL(url).pathname === '/setting' ? abortApi.fetchImpl(url, init) : makeImageResponse(Buffer.from('x')) } }
  const abortClient = apiClient.createJmClient({ fetchImpl: abortAware.fetchImpl, apiDomains: ['a.test'], imageDomains: ['img.test'], sleep: async () => {} })
  await assert.rejects(abortClient.downloadImage('123457', '00001.webp', controller.signal), error => error.name === 'AbortError')
  check('aborted signal stops download', true)
}

function createRecordingClient(album, chapters, options = {}) {
  const calls = []
  const bytes = options.bytes || Buffer.from('page')
  return {
    calls,
    async getAlbum(id) { calls.push(['album', id]); return album },
    async getChapterImages(id) { calls.push(['chapter', id]); return chapters[id] || [] },
    async getScrambleId(id) { calls.push(['scramble', id]); return '220980' },
    async downloadImage(chapterId, fileName) {
      calls.push(['image', chapterId, fileName])
      if (options.failFiles && options.failFiles.includes(fileName)) throw new Error('download failed')
      return bytes
    },
  }
}

// 验证整本页序、失败重试和中止行为。
async function testExtract(tmpRoot) {
  section('extract orchestration')
  const logger = makeLogger()
  const image = await sharp({ create: { width: 12, height: 18, channels: 3, background: '#336699' } }).jpeg().toBuffer()
  const album = { id: '100000', name: '本子', seriesId: '100000', chapters: [{ id: '100001', sort: 1 }, { id: '100002', sort: 2 }] }
  const chapters = { 100001: ['00001.webp', '00002.webp'], 100002: ['00001.webp', '00002.webp'] }
  const plans = []
  const run = (client, limits, id = '100000') => jmExtract.extractJmToPdf({ client, id, pdfPath: path.join(tmpRoot, `extract-${id}-${plans.length}.pdf`), limits, signal: new AbortController().signal, logger, onPlan: plan => plans.push(plan) })
  const client = createRecordingClient(album, chapters, { bytes: image })
  const result = await run(client, { concurrency: 2 })
  check('whole album extracted in chapter order', result.pages === 4)
  check('images requested in page order', JSON.stringify(client.calls.filter(call => call[0] === 'image').map(call => `${call[1]}/${call[2]}`)) === JSON.stringify(['100001/00001.webp', '100001/00002.webp', '100002/00001.webp', '100002/00002.webp']))
  check('scramble id fetched once', client.calls.filter(call => call[0] === 'scramble').length === 1)
  check('plan reported before download', plans.length === 1 && plans[0].pages === 4)

  const chapterClient = createRecordingClient({ id: '100002', name: '章节', seriesId: '100000', chapters: [{ id: '100002', sort: 2 }] }, chapters, { bytes: image })
  const chapterResult = await run(chapterClient, { concurrency: 2 }, '100002')
  check('chapter id extracts only that chapter', chapterResult.pages === 2 && JSON.stringify(chapterClient.calls.filter(call => call[0] === 'chapter')) === JSON.stringify([['chapter', '100002']]))

  const many = { 100001: Array.from({ length: 301 }, (_, index) => `${String(index + 1).padStart(5, '0')}.webp`) }
  const single = { id: '100000', name: '本子', seriesId: '100000', chapters: [{ id: '100001', sort: 1 }] }
  const limits = { concurrency: 3 }
  const full = await run(createRecordingClient(single, many, { bytes: image }), limits)
  check('all 301 pages are included', full.pages === 301 && plans.at(-1).pages === 301)
  const broken = createRecordingClient(single, many, { bytes: image, failFiles: ['00002.webp'] })
  await assert.rejects(run(broken, limits), /第 2 页重试 3 次/)
  check('failed page gets four attempts total and stops later batches',
    broken.calls.filter(call => call[2] === '00002.webp').length === 4 && !broken.calls.some(call => call[2] === '00004.webp'))
  await assert.rejects(run(createRecordingClient(single, { 100001: [] }, { bytes: image }), limits), error => error.code === 'not-found')
  check('album without pages is not found', true)
  const aborted = new AbortController()
  aborted.abort()
  await assert.rejects(jmExtract.extractJmToPdf({ client, id: '100000', pdfPath: path.join(tmpRoot, 'aborted.pdf'), limits, signal: aborted.signal, logger }), /abort/)
  check('aborted job stops before writing', !fs.existsSync(path.join(tmpRoot, 'aborted.pdf')) || fs.statSync(path.join(tmpRoot, 'aborted.pdf')).size === 0)
  check('error hints hide internals', jmExtract.describeJmError(new apiClient.JmApiError('not-found', 'x')).includes('未找到') && jmExtract.describeJmError(new apiClient.JmApiError('blocked', 'secret')).includes('拒绝') && !jmExtract.describeJmError(new Error('secret token')).includes('secret') && jmExtract.describeJmError(new Error('x'), aborted.signal).includes('超时') && jmExtract.describeJmError({ code: 'PARTICIPATION_DISABLED' }).includes('私聊总开关'))
}

// 验证私聊入口仅发送完整且未超限的文件，并在任务结束后清理目录。
async function testHandler(tmpRoot) {
  section('private chat handler')
  const album = { id: '1495881', name: '章节', series_id: '477089', series: [{ id: '477089', sort: '1' }, { id: '1495881', sort: '140' }] }
  const chapters = { 12345: ['00001.webp'], 1495881: ['00001.webp', '00002.webp', '00003.webp'] }
  const image = await sharp({ create: { width: 16, height: 24, channels: 3, background: '#445566' } }).webp().toBuffer()
  const api = createFakeApi({ albums: { 12345: { id: '12345', name: '单章' }, 1495881: album }, chapters, imageBytes: image })
  const deps = { client: apiClient.createJmClient({ fetchImpl: api.fetchImpl, apiDomains: ['a.test'], imageDomains: ['img.test'], sleep: async () => {} }), limits: { concurrency: 2 } }
  const logger = makeLogger()
  const ctx = { logger: () => logger }
  // 触发账号完全来自控制台名单，测试前先把两个测试账号写入名单。
  fs.writeFileSync(allowlist.getJmAllowlistFile(), JSON.stringify({ version: 1, accounts: ['10001', '20002'] }))

  const session = makeSession({ content: 'jm1495881' })
  const fileStateAtSend = []
  const originalSend = session.send.bind(session)
  session.send = async message => {
    if (message && message.type === 'file') fileStateAtSend.push(fs.existsSync(fileURLToPath(message.attrs.src)))
    return originalSend(message)
  }
  let nextCalls = 0
  await jmExtract.handleJmExtractInput(ctx, session, () => { nextCalls += 1; return 'next' }, deps)
  const file = session.sent[1]
  const pdfPath = file && file.type === 'file' ? fileURLToPath(file.attrs.src) : ''
  check('listed account request acknowledged with page count', session.sent[0] === '正在提取 JM1495881（共 3 页），请稍候…')
  check('pdf sent as file element', !!file && file.type === 'file' && file.attrs.title === 'JM1495881.pdf' && fs.existsSync(pdfPath) === false)
  check('file existed when sent and job reported', JSON.stringify(fileStateAtSend) === '[true]' && nextCalls === 0 && logger.logs.some(entry => entry.level === 'info' && /pages=3/.test(entry.text)))
  check('job directory removed after send', fs.readdirSync(process.env.JM_WORKDIR).length === 0)

  // 第 2 页先遇到网络错误和损坏图片，直到最后一次重试才成功。
  for (const recover of [true, false]) {
    const hosts = []
    const client = apiClient.createJmClient({
      apiDomains: ['a.test'], imageDomains: ['b.test', 'c.test', 'd.test', 'e.test'],
      // 记录每次实际请求的图床，防止单页重试与客户端重试叠加。
      async fetchImpl(url, init) {
        const parsed = new URL(url)
        if (!parsed.pathname.endsWith('/00002.webp')) return api.fetchImpl(url, init)
        hosts.push(parsed.host)
        if (hosts.length === 1) throw new Error('network down')
        return makeImageResponse(recover && hosts.length === 4 ? image : Buffer.from('corrupt'))
      },
    })
    const retry = makeSession({ content: 'jm1495881' })
    const previousFirstPage = api.requests.filter(r => r.pathname.endsWith('/00001.webp')).length
    await jmExtract.handleJmExtractInput(ctx, retry, () => 'passed', { ...deps, client })
    check('retry rotates hosts exactly three times without redownloading successful pages',
      hosts.join(',') === 'img.test,b.test,c.test,d.test'
        && api.requests.filter(r => r.pathname.endsWith('/00001.webp')).length === previousFirstPage + 1)
    if (recover) check('last retry succeeds and sends PDF', retry.sent[1]?.type === 'file')
    else check('missing page rejects the entire file and reports its number',
      retry.sent.length === 2 && String(retry.sent[1]).includes('第 2 页重试 3 次') && !fs.readdirSync(process.env.JM_WORKDIR).length)
  }
  const oversized = makeSession({ content: 'jm1495881' })
  const before = api.requests.filter(item => item.pathname.startsWith('/media/')).length
  await jmExtract.handleJmExtractInput(ctx, oversized, () => 'passed', { ...deps, limits: { concurrency: 1, maxPdfBytes: 200 } })
  check('oversize stops after one page without sending or retrying, then clears workspace',
    oversized.sent.length === 2 && String(oversized.sent[1]).includes('PDF 大小超过')
      && api.requests.filter(item => item.pathname.startsWith('/media/')).length === before + 1
      && !fs.readdirSync(process.env.JM_WORKDIR).length)

  for (const [label, override] of [
    ['group chat', { isDirect: false, guildId: '10001', channelId: '10001' }],
    ['direct session with guild', { guildId: '10001' }],
    ['unlisted account', { userId: '30003', channelId: 'private:30003' }],
  ]) {
    const bypass = makeSession({ content: 'jm123456', ...override })
    nextCalls = 0
    const outcome = await jmExtract.handleJmExtractInput(ctx, bypass, () => { nextCalls += 1; return 'passed' }, deps)
    check(`${label} passes through untouched`, outcome === 'passed' && nextCalls === 1 && bypass.sent.length === 0)
  }
  const noise = makeSession({ content: 'jm 不是指令' })
  check('non-command passes through', await jmExtract.handleJmExtractInput(ctx, noise, () => 'passed', deps) === 'passed' && noise.sent.length === 0)

  // 名单损坏时一律拒绝触发，并且不向用户暴露功能。
  fs.writeFileSync(allowlist.getJmAllowlistFile(), '{ not json')
  const corrupt = makeSession({ content: 'jm1495881' })
  nextCalls = 0
  const corruptOutcome = await jmExtract.handleJmExtractInput(ctx, corrupt, () => { nextCalls += 1; return 'passed' }, deps)
  check('corrupt allowlist passes through untouched', corruptOutcome === 'passed' && nextCalls === 1 && corrupt.sent.length === 0 && logger.logs.some(entry => entry.level === 'warn' && /allowlist unreadable/.test(entry.text)))
  fs.writeFileSync(allowlist.getJmAllowlistFile(), JSON.stringify({ version: 1, accounts: ['10001', '20002'] }))
  const listed = makeSession({ userId: '20002', channelId: 'private:20002', content: 'jm12345' })
  check('second listed account may trigger a 5-digit extraction', await jmExtract.handleJmExtractInput(ctx, listed, () => 'passed', deps) === undefined
    && listed.sent.length === 2 && listed.sent[1]?.attrs?.title === 'JM12345.pdf')

  const notFound = makeSession({ content: 'jm999999' })
  await jmExtract.handleJmExtractInput(ctx, notFound, () => 'passed', { ...deps, client: apiClient.createJmClient({ fetchImpl: createFakeApi({}).fetchImpl, apiDomains: ['a.test'], sleep: async () => {} }) })
  check('missing album reports friendly failure', notFound.sent.length === 1 && notFound.sent[0] === '提取失败：未找到该编号，请确认是正确的禁漫编号' && fs.readdirSync(process.env.JM_WORKDIR).length === 0)

  const failingSession = makeSession({ content: 'jm1495881' })
  const failingSend = failingSession.send
  failingSession.send = async message => { if (message && message.type === 'file') throw Object.assign(new Error('closed'), { code: 'PARTICIPATION_DISABLED' }); return failingSend.call(failingSession, message) }
  await jmExtract.handleJmExtractInput(ctx, failingSession, () => 'passed', deps)
  check('disabled private switch reported', failingSession.sent[1] === '提取失败：私聊总开关已关闭，无法发送文件' && fs.readdirSync(process.env.JM_WORKDIR).length === 0)

  let release
  const pending = createRecordingClient({ id: '1495881', name: '章节', seriesId: '477089', chapters: [{ id: '1495881', sort: 140 }] }, chapters, { bytes: image })
  const waiters = []
  pending.downloadImage = async () => { if (!release) await new Promise(resolve => waiters.push(resolve)); return image }
  const busyDeps = { ...deps, client: pending }
  const first = makeSession({ content: 'jm1495881' })
  const running = jmExtract.handleJmExtractInput(ctx, first, () => 'passed', busyDeps)
  for (let attempt = 0; waiters.length < 2 && attempt < 200; attempt += 1) await new Promise(resolve => setTimeout(resolve, 5))
  check('first request reaches the pending download', waiters.length === 2)
  const second = makeSession({ content: 'jm1495881' })
  await jmExtract.handleJmExtractInput(ctx, second, () => 'passed', busyDeps)
  check('second request rejected while busy', second.sent[0] === '正在处理另一个提取任务，请稍后再试')
  release = true
  for (const resolve of waiters.splice(0)) resolve()
  await running
  check('job slot released after completion', first.sent.length === 2)

  const workdir = process.env.JM_WORKDIR
  fs.mkdirSync(path.join(workdir, '1700000000000-12345'), { recursive: true })
  fs.mkdirSync(path.join(workdir, '1700000000000-123456'), { recursive: true })
  fs.writeFileSync(path.join(workdir, '1700000000000-123456', 'JM123456.pdf'), 'stale')
  fs.writeFileSync(path.join(workdir, 'keep.txt'), 'keep')
  await jmExtract.cleanupJmWorkspace(logger)
  check('startup cleanup removes 5-digit job directories', !fs.existsSync(path.join(workdir, '1700000000000-12345')))
  check('startup cleanup removes only stale job directories', !fs.existsSync(path.join(workdir, '1700000000000-123456')) && fs.existsSync(path.join(workdir, 'keep.txt')))
}

// 验证插件入口以最高优先级注册 jm 中间件，并在卸载时清理状态。
async function testPluginWiring() {
  section('plugin wiring')
  const original = jmExtract.handleJmExtractInput
  const seen = []
  const plugin = require(PLUGIN_PATH)
  const disposeHandlers = []
  const ctx = {
    middlewares: [],
    command(name, desc) { const command = { name, desc, action() { return command } }; return command },
    middleware(handler, prepend = false) { this.middlewares.push({ handler, prepend }) },
    logger() { return { info() {}, warn() {}, error() {} } },
    on(event, handler) { if (event === 'dispose') disposeHandlers.push(handler) },
    async dispose() { for (const handler of disposeHandlers.splice(0)) await handler() },
  }
  jmExtract.handleJmExtractInput = (context, session, next) => { seen.push(session.content); return 'jm-handled' }
  try {
    plugin.apply(ctx)
    const session = makeSession({ content: 'jm123456' })
    const outcomes = []
    for (const entry of ctx.middlewares) outcomes.push(await entry.handler(session, () => 'passed'))
    const index = outcomes.indexOf('jm-handled')
    check('jm middleware registered with prepend flag', index >= 0 && ctx.middlewares[index].prepend === true)
    check('jm middleware runs before other prepended middleware', ctx.middlewares.slice(0, index).every(entry => entry.prepend))
    check('unrelated content still falls through', seen.length === 1 && outcomes.filter(item => item === 'jm-handled').length === 1)
  } finally {
    await ctx.dispose()
    jmExtract.handleJmExtractInput = original
  }
}

async function main() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'jm-extract-'))
  const previous = {}
  for (const name of ['DONGXUELIAN_AI_DATA_DIR', 'JM_WORKDIR', 'JM_MAX_PAGES', 'JM_IMAGE_CONCURRENCY', 'BILI_WORKDIR', 'BILI_COOKIES_FILE', 'BILI_TEST_VIDEO_FILE']) {
    previous[name] = process.env[name]
  }
  process.env.DONGXUELIAN_AI_DATA_DIR = path.join(tmpRoot, 'data')
  process.env.JM_WORKDIR = path.join(tmpRoot, 'work')
  process.env.BILI_WORKDIR = path.join(tmpRoot, 'bili')
  process.env.BILI_COOKIES_FILE = path.join(tmpRoot, 'cookies.txt')
  process.env.BILI_TEST_VIDEO_FILE = path.join(tmpRoot, 'test.mp4')
  delete process.env.JM_MAX_PAGES
  delete process.env.JM_IMAGE_CONCURRENCY
  fs.mkdirSync(process.env.JM_WORKDIR, { recursive: true })
  try {
    await testTriggerAndAllowlist(tmpRoot)
    await testPageImage()
    await testPdfWriter(tmpRoot)
    await testApiClient(tmpRoot)
    await testExtract(tmpRoot)
    await testHandler(tmpRoot)
    await testPluginWiring()
    process.env.JM_MAX_PAGES = '1'
    process.env.JM_IMAGE_CONCURRENCY = '99'
    const limits = jmExtract.resolveJmLimits()
    check('legacy page limit ignored and concurrency still bounded', !('maxPages' in limits) && limits.concurrency === 6, JSON.stringify(limits))
    console.log(`\n=== jm-extract summary ===`)
    console.log(`passed: ${passed}, failed: ${failed}`)
    if (failed) process.exitCode = 1
  } finally {
    jmExtract.clearJmRuntimeState()
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
