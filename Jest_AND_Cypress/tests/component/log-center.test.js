import { mount, flushPromises } from '@vue/test-utils'
import { nextTick, h, KeepAlive, defineComponent, ref } from 'vue'
import LogCenter from '../../../packages/koishi-plugin-dashboard/frontend/src/components/LogCenter.vue'
import * as api from '../../../packages/koishi-plugin-dashboard/frontend/src/api'

jest.mock('../../../packages/koishi-plugin-dashboard/frontend/src/components/log-center.css',()=>({}))
jest.mock('../../../packages/koishi-plugin-dashboard/frontend/src/api',()=>({
  fetchLogCenter:jest.fn(), fetchLogs:jest.fn(), fetchLoggingConfig:jest.fn(), saveTraceConfig:jest.fn(),
  isAdminRequired:res=>res?.code==='ADMIN_REQUIRED',
}))
const source=(result)=>({ok:true,data:result})
const record={id:'1',channelLabel:'记录一',statusLabel:'已回复',typeLabels:['文本'],at:100000,elapsedMs:43,events:[]}
const common={total:57,page:1,limit:50,window:{from:0,to:100100,snapshot:100099},timeZone:'Asia/Shanghai'}
const list=(label,page=1)=>source({...common,page,filters:{},anonymousDays:[],items:[{...record,channelLabel:label}]})
const active=ref(true)
const host=defineComponent({setup:()=>()=>h(KeepAlive,null,()=>active.value?h(LogCenter):null)})
const admin=jest.fn()
let wrapper
let hidden=false
let slow
let authorized=true
function fixture(view,params){
  if (!authorized) return {ok:false,code:'ADMIN_REQUIRED',data:null}
  if (view==='config') return source({config:{enabled:true,preview:false},previewNotice:'所有设备可见'})
  if (view==='list') {
    if (slow) return new Promise(resolve=>{slow=resolve})
    return list(params.page===2?'记录二':params.sender || '记录一',params.page)
  }
  if (view==='detail') return source({item:record,related:[]})
  if (view==='activity') return source({...common,categories:{},items:[{id:'abc',at:100000,title:'协议离线'}]})
  if (view==='today') return source({today:{received:2,replied:1,failed:1,averageMs:43,unknown:0,partial:0}})
  throw new Error('unexpected endpoint '+view)
}
async function click(label){
  const node=wrapper.findAll('button').find(button=>button.text().includes(label))
  expect(node).toBeDefined()
  await node.trigger('click')
  await flushPromises()
}
async function open(){
  wrapper=mount(host,{global:{provide:{showAdminDialog:admin,switchDashboardTab:jest.fn()}}})
  await flushPromises()
}
beforeEach(()=>{
  jest.useFakeTimers({doNotFake:['setImmediate','nextTick']})
  jest.resetAllMocks()
  active.value=true
  authorized=true
  hidden=false
  slow=null
  jest.spyOn(document,'hidden','get').mockImplementation(()=>hidden)
  api.fetchLogCenter.mockImplementation(async (view,params)=>fixture(view,params))
  api.fetchLogs.mockResolvedValue(source({entries:[{id:1,level:'E',message:'原始行'}]}))
  api.fetchLoggingConfig.mockResolvedValue(source({config:{enabled:false}}))
})
afterEach(()=>{wrapper?.unmount();jest.useRealTimers();jest.restoreAllMocks()})

test('追踪翻页、详情返回保留查询条件，其他栏目独立，重置不用旧快照',async()=>{
  await open()
  expect(api.fetchLogs).not.toHaveBeenCalled()
  expect(api.fetchLogCenter.mock.calls.filter(([name])=>name==='list')).toHaveLength(1)
  await wrapper.get('[placeholder="昵称或账号"]').setValue('小明')
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  expect(wrapper.text()).toContain('小明')
  await click('下一页')
  await click('记录二')
  expect(wrapper.text()).toContain('处理时间线')
  await click('返回消息追踪')
  expect(wrapper.text()).toContain('记录二')
  await click('运行动态')
  expect(wrapper.text()).toContain('协议离线')
  expect(wrapper.text()).not.toContain('小明')
  await click('消息追踪')
  const last=()=>api.fetchLogCenter.mock.calls.filter(([name])=>name==='list').at(-1)[1]
  expect(last()).toMatchObject({page:2,snapshot:100099,sender:'小明'})
  await click('重置')
  expect(last()).toMatchObject({page:1,snapshot:undefined,sender:''})
})

test('切栏、后台和卸载终止在途请求；旧回包不覆盖新页也不恢复轮询',async()=>{
  await open()
  slow=true
  await click('刷新')
  const previous=slow
  const signal=api.fetchLogCenter.mock.calls.filter(([name])=>name==='list').at(-1)[2]
  slow=null
  await click('原始日志')
  expect(signal.aborted).toBe(true)
  previous(list('过时内容'))
  await flushPromises()
  expect(wrapper.text()).toContain('原始行')
  await click('消息追踪')
  expect(wrapper.text()).not.toContain('过时内容')
  hidden=true
  document.dispatchEvent(new Event('visibilitychange'))
  const calls=api.fetchLogCenter.mock.calls.length
  const logs=api.fetchLogs.mock.calls.length
  await jest.advanceTimersByTimeAsync(60000)
  expect(api.fetchLogCenter).toHaveBeenCalledTimes(calls)
  expect(api.fetchLogs).toHaveBeenCalledTimes(logs)
  hidden=false
  document.dispatchEvent(new Event('visibilitychange'))
  await flushPromises()
  expect(api.fetchLogCenter).toHaveBeenCalledTimes(calls+3)
  active.value=false
  await nextTick()
  await jest.advanceTimersByTimeAsync(60000)
  expect(api.fetchLogCenter).toHaveBeenCalledTimes(calls+3)
})

test('受限时不显示记录并暂停轮询，预览二次确认不改变追踪总开关',async()=>{
  authorized=false
  await open()
  expect(wrapper.text()).not.toContain('记录一')
  const count=api.fetchLogCenter.mock.calls.length
  await jest.advanceTimersByTimeAsync(60000)
  expect(api.fetchLogCenter).toHaveBeenCalledTimes(count)
  await click('验证管理员')
  authorized=true
  await admin.mock.calls[0][1]()
  await flushPromises()
  expect(wrapper.text()).toContain('记录一')
  const confirm=jest.spyOn(window,'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  const preview=wrapper.findAll('.log-actions input')[1]
  await preview.setValue(true)
  expect(api.saveTraceConfig).not.toHaveBeenCalled()
  api.saveTraceConfig.mockResolvedValue(source({}))
  await preview.setValue(true)
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('所有设备可见'))
  expect(api.saveTraceConfig).toHaveBeenCalledWith({enabled:true,preview:true,confirmPreview:true})
})
