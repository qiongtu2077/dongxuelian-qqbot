'use strict'
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { PassThrough } = require('node:stream')

const enabled = { enabled: true, preview: false }
const preview = { enabled: true, preview: true }

// --- 实际路由与管理员权限 --- //

// 使用真实路由及双层令牌，隔离请求与响应，禁止打开网络服务。
function request(method, headers, payload, endpoint = '/dashboard/api/message-trace/config') {
  const { dispatch } = require('../lib/router')
  return new Promise(resolve => {
    const req = Object.assign(new PassThrough(), {
      method, url: endpoint, socket: { remoteAddress: '192.0.2.21' },
      headers: { host: '127.0.0.1:5150', 'content-type': 'application/json', ...headers },
    })
    const res = {
      writeHead(status) { this.status = status },
      end(text) { resolve({ status: this.status, ...JSON.parse(text) }) },
    }
    const url = new URL(endpoint, 'http://127.0.0.1')
    assert.equal(dispatch(req, res, url.pathname, url), true)
    req.end(typeof payload === 'string' ? payload : JSON.stringify(payload))
  })
}

// 读写均要求管理员，预览首次启用要求明确确认，配置损坏时不回显原文。
async function testConfig(dir) {
  const auth = require('../lib/auth')
  const { loadManagementModule } = require('koishi-plugin-dongxuelian-ai/lib/public/management-runtime')
  const shared = loadManagementModule('diagnostics.messageTraceConfig')
  const file = path.join(dir, shared.TRACE_CONFIG_FILE)
  const login = { authorization: 'Bearer ' + auth.createToken() }
  const admin = { ...login, 'x-admin-token': auth.createAdminToken() }
  for (const method of ['GET', 'PUT']) {
    assert.equal((await request(method, {}, enabled)).status, 401)
    assert.equal((await request(method, login, enabled)).status, 403)
  }
  assert.deepEqual((await request('GET', admin)).config, enabled)
  for (const input of ['{', null, [], {enabled: true}, { ...enabled, preview: 1 }, { ...enabled, extra: 1 }]) {
    assert.equal((await request('PUT', admin, input)).status, 400)
  }
  assert.equal((await request('PUT', admin, 'x'.repeat(1025))).status, 413)
  const denied = await request('PUT', admin, preview)
  assert.equal(denied.code, 'PREVIEW_CONFIRMATION_REQUIRED')
  assert.match(denied.previewNotice, /所有已授权设备/)
  assert(!fs.existsSync(file))
  assert.equal((await request('PUT', admin, { ...preview, confirmPreview: true })).status, 200)
  assert.deepEqual(shared.readMessageTraceConfig(), preview)
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), preview)
  assert.deepEqual((await request('GET', admin)).config, preview)
  assert.equal((await request('PUT', admin, { enabled: false, preview: true })).status, 200)
  assert.deepEqual(shared.readMessageTraceConfig(), { enabled: false, preview: true })
  fs.writeFileSync(file, 'broken_fixture_not_for_response')
  const broken = await request('GET', admin)
  assert.equal(broken.status, 500)
  assert.deepEqual(broken.config, { enabled: false, preview: false })
  assert(!JSON.stringify(broken).includes('broken_fixture_not_for_response'))
  assert.equal((await request('PUT', admin, preview)).status, 400)
  assert.equal((await request('PUT', admin, enabled)).status, 200)
  assert.deepEqual(shared.readMessageTraceConfig(), enabled)
  assert(!fs.readdirSync(dir).some(name => name.startsWith(shared.TRACE_CONFIG_FILE+'.')))
}

function testTraceLanguage() {
  const {loadManagementModule}=require('koishi-plugin-dongxuelian-ai/lib/public/management-runtime')
  const {TRACE_CODES}=loadManagementModule('diagnostics.messageTrace')
  const {describeTraceEvent,describeReason}=require('../lib/trace-language')
  const labels={
    'message.received':'收到用户消息', 'message.classified':'识别消息类型', 'message.trigger':'满足触发条件',
    'rule.skip':'正常跳过', 'rule.block':'规则拦截', 'rule.defer':'暂缓处理', 'rule.cancel':'取消处理',
    'command.handled':'指令处理完成', 'route.handoff':'移交其他功能', 'route.next':'进入后续插件',
    'resource.task':'关联资源任务', 'media.task':'关联媒体任务', 'media.cache':'复用媒体结果',
    'queue.accepted':'进入队列', 'queue.started':'开始执行', 'queue.rejected':'队列拒绝',
    'queue.cleanup':'等待任务退出', 'queue.released':'释放频道', 'turn.exited':'业务退出',
    'turn.cancelled':'轮次取消', 'turn.extended':'延长文字备用时限', 'turn.settled':'队列结算',
    'turn.finished':'处理结束', 'turn.quarantined':'清理超时，频道已隔离',
    'stage.start':'阶段开始', 'stage.end':'阶段结束', 'model.attempt':'请求模型', 'model.success':'模型返回结果',
    'model.failure':'模型请求失败', 'model.empty':'模型未返回可见内容', 'model.fallback':'切换备用模型',
    'reply.notice':'生成失败提示', 'reply.empty':'没有可用回复', 'reply.failed':'生成回复失败',
    'send.submit':'提交发送', 'send.confirmed':'协议确认', 'send.rejected':'协议拒绝',
    'send.unknown':'发送结果未知', 'send.throttled':'回复被限频', 'send.blocked':'发送受限',
  }
  assert.deepEqual(Object.keys(labels).sort(),Object.keys(TRACE_CODES).sort())
  for (const [code,label] of Object.entries(labels)) {
    const event={code,at:123,module:TRACE_CODES[code]}
    const first=describeTraceEvent({...event,message:'ETIMEDOUT'})
    const rewritten=describeTraceEvent({...event,message:'操作成功'})
    assert.equal(first.label,label,code)
    assert.equal(rewritten.label,label,code)
    assert.equal(first.detail,rewritten.detail)
  }
  assert.equal(describeReason('unobserved'),'原因暂未确定')
}

async function testTraceQueries(dir) {
  const auth = require('../lib/auth')
  const {samples,seedTraces}=require('./trace-samples')
  const login = { authorization:'Bearer '+auth.createToken() }
  const admin = { ...login, 'x-admin-token':auth.createAdminToken() }
  const get = (url,headers=admin) => request('GET',headers,undefined,'/dashboard/api/message-trace/'+url)
  for (const path of ['list','detail','copy','today']) {
    assert.equal((await get(path,{})).status,401)
    assert.equal((await get(path,login)).status,403)
  }
  const ids=await seedTraces(dir)
  fs.writeFileSync(path.join(dir,'dashboard-group-names.json'),JSON.stringify({'10001':'测试群'}))
  const page=await get('list?range=today')
  assert.equal(page.status,200)
  assert.equal(page.total,10)
  assert.equal(page.removed,1)
  assert.equal(page.anonymousDays[0].anonymous,1)
  assert(page.items.every(item=>!item.events && !item.preview && item.channelLabel==='测试群'))
  const all=await get('list?all=1')
  assert.equal(all.total,12)
  for (const [i,id] of ids.entries()) {
    const detail=await get('detail?id='+id)
    assert.equal(detail.status,200)
    assert.equal(detail.item.statusLabel,samples[i][2])
    assert.equal(detail.item.reasonLabel,samples[i][3])
    assert(detail.item.events.every((e,n,a)=>e.label && e.label!=='未识别的事件' && (!n||a[n-1].at<=e.at)))
  }
  const filtered=await get('list?range=1h&session=group&channelId=10001&sender=81234&messageType=text&trigger=mention&status=recovered&reason=TIMEOUT')
  assert.deepEqual(filtered.items.map(row=>row.id), [ids[5]])
  assert.equal((await get('list?range=10m&session=private')).total,0)
  assert.equal((await get('list?range=yesterday')).total,0)
  assert.equal((await get('list?range=custom&from='+all.window.from+'&to='+all.window.to+'&all=1')).total,12)
  assert.equal((await get('list?all=1&page=2&snapshot='+all.window.snapshot)).items.length,0)
  const today=await get('today')
  assert.equal(today.today.averageMs,200)
  assert(today.timeZone && !today.observations)
  for (const [metric,count] of Object.entries({received:12,replied:2,failed:4,unknown:1,partial:1,latency:2})) {
    if (metric!=='latency') assert.equal(today.today[metric],count,metric)
    assert.equal((await get('list?range=today&metric='+metric)).total,count,metric)
  }
  for (const url of ['list?range=custom','list?range=custom&from=10&to=1','list?status=bad','list?page=-1','list?page=999','detail?id=../a','copy','copy?id='+ids[0]+'&id='+ids[1]]) {
    assert.equal((await get(url)).status,400,url)
  }
  const expired=await get('detail?id='+'f'.repeat(32))
  assert.equal(expired.status,404)
  assert.match(expired.message,/参与设置及记录保留范围/)
  assert.equal(expired.retention.skippedHours,24)
  await request('PUT',admin,{...preview,confirmPreview:true})
  assert.equal((await get('detail?id='+ids[1])).item.preview,'示例正文')
  const copied=await get('copy?id='+ids[1])
  assert.equal(copied.status,200)
  assert.doesNotMatch(copied.text,/示例正文|示例昵称|测试群|senderId|channelId|preview/)
  await request('PUT',admin,enabled)
  assert(!('preview' in (await get('detail?id='+ids[1])).item))
  await require('./trace-incidents-test').exercise({dir,request,admin,login,ids})
  fs.writeFileSync(path.join(dir,'message-trace/manifest.json'),'broken')
  const damaged=await get('list')
  assert.equal(damaged.incomplete,true)
  assert.equal((await get('today')).status,503)
  assert.equal((await request('GET',admin,undefined,'/dashboard/api/bot/activity')).status,200)
  console.log('PASS authorized trace filters, timeline, retention, metrics, privacy and raw log isolation')
}

// --- 本地部署、备份与清理 --- //

// 旧清单即便将追踪列为可删除文件，也必须在读取摘要及实际删除之前跳过。
function testLocalDeploy(app, dir) {
  const dh = require('../lib/deploy-helpers')
  const uninstall = require('../lib/deploy-uninstall')
  const root = path.join(dir, 'message-trace')
  const row = path.join(root, 'sample.jsonl')
  const config = path.join(dir, 'message-trace-config.json')
  const deviceKey = path.join(dir,'lianboard-devices/identity/private.pem')
  fs.mkdirSync(path.dirname(deviceKey),{recursive:true})
  fs.writeFileSync(deviceKey,'synthetic-private-key')
  fs.mkdirSync(root,{recursive:true})
  fs.writeFileSync(row, 'synthetic-sample')
  const alias = path.join(app, 'data', 'trace-link')
  fs.symlinkSync(root, alias, process.platform === 'win32' ? 'junction' : 'dir')
  const ordinary = 'data/ai-provider.txt'
  const localRow = path.join(app, 'data', 'message-trace', 'old.jsonl')
  fs.mkdirSync(path.dirname(localRow), { recursive: true })
  fs.writeFileSync(localRow, 'legacy-sample')
  fs.writeFileSync(path.join(app, ordinary), 'before')
  const change = dh.writeTrackedLocalFile(ordinary, 'after', {}, 1)
  assert.equal(fs.readFileSync(path.join(app, change.backup), 'utf8'), 'before')
  const keep = ['data/message-trace/old.jsonl', 'data/trace-link/sample.jsonl']
  const external = !dir.startsWith(app + path.sep)
  if (!external) keep.push(path.relative(app, row), path.relative(app, config),path.relative(app,deviceKey))
  dh.writeLocalDeployManifest({ version: 1, files: [change, ...keep.map(item => ({ path:item, deleteByDefault:true }))] })
  const snapshot = dh.buildLocalConfigPreview()
  for (const rel of keep) {
    assert.equal(snapshot.files.find(item => item.path === rel)?.action, 'keep')
    assert.throws(() => dh.writeTrackedLocalFile(rel, 'replace', {}, 2), /追踪/)
  }
  assert.throws(() => dh.writeTrackedLocalFile('data/trace-link/new.jsonl', 'replace', {}, 2), /追踪/)
  assert(snapshot.protected.some(item => item.path.endsWith('/message-trace-config.json')))
  if (external) assert(!JSON.stringify(snapshot).includes(dir))
  for (const file of [row, config, deviceKey]) {
    assert.equal(dh.backupLocalDeployFile(file, 'alias', 2), '')
    assert.equal(uninstall.createUninstallItem('fixture', 'fixture', '', [file]), null)
    assert.throws(() => uninstall.assertSafeUninstallTarget({fullPath:file, scope:'project'}), /追踪/)
  }
  assert(!fs.existsSync(path.join(app, 'data/backups/dashboard-local-deploy/2')))
  assert.equal(uninstall.createUninstallItem('fixture', 'fixture', '', [dir]), null)
  const result = dh.deleteLocalConfigFiles()
  assert(result.ok)
  assert(!fs.existsSync(path.join(app, ordinary)))
  assert.equal(fs.readFileSync(localRow, 'utf8'), 'legacy-sample')
  assert.equal(fs.readFileSync(row, 'utf8'), 'synthetic-sample')
  assert.equal(fs.readFileSync(deviceKey,'utf8'),'synthetic-private-key')
  assert.deepEqual(JSON.parse(fs.readFileSync(config, 'utf8')), enabled)
}

function testShellDeploy(root) {
  const scripts = path.join(root, 'scripts')
  const src = path.join(root, 'packages/fixture')
  const dest = path.join(root, 'node_modules/fixture')
  const nested = path.join(root, 'data/data')
  for (const dir of [scripts, path.join(src,'lib'), path.join(dest,'data/message-trace'), path.join(nested,'message-trace')]) {
    fs.mkdirSync(dir, {recursive:true})
  }
  for (const name of ['seal-data-dir.sh','deploy-package.sh']) fs.copyFileSync(path.resolve(__dirname,'../../../scripts',name),path.join(scripts,name))
  fs.writeFileSync(path.join(src,'package.json'),JSON.stringify({name:'fixture',version:'1.0.0'}))
  fs.writeFileSync(path.join(dest,'data/message-trace/sample.jsonl'),'preserve')
  fs.writeFileSync(path.join(nested,'message-trace/sample.jsonl'),'preserve')
  fs.writeFileSync(path.join(nested,'message-trace-config.json'),'{}')
  fs.writeFileSync(path.join(nested,'ordinary.txt'),'ordinary')
  const env = {...process.env, KOISHI_DIR:'', KOISHI_APP_DIR:'', KOISHI_YML:'', DONGXUELIAN_AI_DATA_DIR:'', DATA_DIR:'', DATA_SEAL_STAMP:'fixture', DATA_SEAL_BACKUP_ROOT:''}
  const run = (...args) => spawnSync('sh',args,{cwd:root,env,encoding:'utf8',timeout:20000})
  const deploy = run('scripts/deploy-package.sh','fixture','fixture')
  assert.notEqual(deploy.status,0)
  assert.match(deploy.stderr,/containing message trace data/)
  assert.equal(fs.readFileSync(path.join(dest,'data/message-trace/sample.jsonl'),'utf8'),'preserve')
  const seal = run('scripts/seal-data-dir.sh')
  assert.equal(seal.status,0,seal.stderr)
  assert.equal(fs.readFileSync(path.join(nested,'message-trace/sample.jsonl'),'utf8'),'preserve')
  assert.equal(fs.readFileSync(path.join(nested,'message-trace-config.json'),'utf8'),'{}')
  assert.deepEqual(fs.readdirSync(path.join(root,'deploy-backups/data-seal-fixture/root/nested-data')),['ordinary.txt'])
  assert.equal(fs.readFileSync(path.join(root,'data/ordinary.txt'),'utf8'),'ordinary')
  for(const directory of [path.join(dest,'data'),nested]) {
    fs.rmSync(path.join(directory,'message-trace'),{recursive:true,force:true})
    fs.rmSync(path.join(directory,'message-trace-config.json'),{force:true})
    fs.mkdirSync(path.join(directory,'lianboard-devices/identity'),{recursive:true})
    fs.writeFileSync(path.join(directory,'lianboard-devices/identity/private.pem'),'device-only-fixture')
  }
  assert.notEqual(run('scripts/deploy-package.sh','fixture','fixture').status,0)
  assert.equal(run('scripts/seal-data-dir.sh').status,0)
  assert.equal(fs.readFileSync(path.join(nested,'lianboard-devices/identity/private.pem'),'utf8'),'device-only-fixture')
  assert.equal(fs.readFileSync(path.join(dest,'data/lianboard-devices/identity/private.pem'),'utf8'),'device-only-fixture')
  assert.deepEqual(fs.readdirSync(path.join(root,'deploy-backups/data-seal-fixture/root/nested-data')),['ordinary.txt'])
  console.log('PASS isolated package replacement and nested archive exclusion for trace and device-only data')
}

// --- 独立进程与临时目录 --- //

// 真实模块按进程缓存路径，使用独立子进程覆盖默认、项目内及项目外数据根。
async function exercise(kind) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-trace-'))
  const app = path.join(tmp, 'app')
  const dir = kind==='external' ? path.join(tmp, 'external') : path.join(app, kind)
  try {
    fs.mkdirSync(path.join(app, 'data'), {recursive:true})
    fs.mkdirSync(dir, {recursive:true})
    process.env.KOISHI_DIR = app
    process.env.KOISHI_APP_DIR = app
    process.env.GLOBAL_LOCAL_MODE = ''
    process.env.DONGXUELIAN_AI_DATA_DIR = kind==='data' ? '' : dir
    await testConfig(dir)
    testLocalDeploy(app,dir)
    if (kind==='data') {
      testShellDeploy(path.join(tmp,'shell-app'))
      testTraceLanguage()
    }
    await testTraceQueries(dir)
    console.log('PASS message trace admin config / deploy protection / backup exclusion',kind)
  } finally {
    assert.equal(path.dirname(fs.realpathSync(tmp)),fs.realpathSync(os.tmpdir()))
    fs.rmSync(tmp,{recursive:true,force:true})
  }
}

// 仅接受三种固定夹具名称，生产目录始终不会成为测试目标。
function main() {
  const cases = ['data','custom','external']
  if (cases.includes(process.argv[2])) return exercise(process.argv[2])
  for (const kind of cases) {
    const child = spawnSync(process.execPath,[__filename,kind],{stdio:'inherit',windowsHide:true,timeout:30000})
    assert.equal(child.status,0,kind+' failed')
  }
}

if (require.main===module) main()
module.exports={request}
