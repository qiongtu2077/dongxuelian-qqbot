import {mount,flushPromises} from '@vue/test-utils'
import {h,defineComponent,KeepAlive,ref,nextTick} from 'vue'
import DeviceManager from '../../../packages/koishi-plugin-dashboard/frontend/src/components/DeviceManager.vue'
import * as api from '../../../packages/koishi-plugin-dashboard/frontend/src/api'

jest.mock('../../../packages/koishi-plugin-dashboard/frontend/src/api',()=>({
  fetchMobile:jest.fn(),issueMobilePairing:jest.fn(),cancelMobilePairing:jest.fn(),revokeMobile:jest.fn(),setMobileLimit:jest.fn(),unbindMobile:jest.fn(),
  isAdminRequired:response=>response?.code==='ADMIN_REQUIRED',clearDashboardSession:jest.fn(),
}))
const pairing={protocol:1,minClientProtocol:1,instanceId:'0'.repeat(36),name:'测试',fingerprint:'a'.repeat(64),validTo:'2036',address:'https://127.0.0.1',pairingId:'b'.repeat(32),code:'pair-secret',expiresAt:Date.now()+600000}
const device={id:'d'.repeat(64),name:'手机 A',version:'2.0',source:'192.0.2.1',boundAt:Date.now(),lastSeen:0,current:false}
const active=ref(true)
const host=defineComponent({setup:()=>()=>h(KeepAlive,null,()=>active.value?h(DeviceManager):null)})
let wrapper
let data,items,hidden
const admin=jest.fn()
const ok=data=>({ok:true,data})
async function click(text){await wrapper.findAll('button').find(b=>b.text().includes(text)).trigger('click');await flushPromises()}
async function open(){wrapper=mount(host,{global:{provide:{showAdminDialog:admin}}});await flushPromises()}
beforeEach(()=>{
  jest.useFakeTimers({doNotFake:['nextTick','setImmediate']})
  jest.resetAllMocks();active.value=true;hidden=false;items=[]
  data={maxDevices:10,canPair:true,devices:[device],audits:[]}
  api.fetchMobile.mockImplementation(async path=>ok(path==='devices'?data:{pairings:items,fingerprint:pairing.fingerprint}))
  api.issueMobilePairing.mockImplementation(async()=>{items=[{id:pairing.pairingId,createdAt:Date.now(),expiresAt:pairing.expiresAt}];return ok({pairing})})
  api.cancelMobilePairing.mockImplementation(async()=>{items=[];return ok({})})
  jest.spyOn(document,'hidden','get').mockImplementation(()=>hidden)
})
afterEach(()=>{wrapper?.unmount();jest.useRealTimers();jest.restoreAllMocks()})

test('本地二维码、完整指纹、取消及页面离开不保留配对秘密',async()=>{
  await open()
  const detail=wrapper.get('.pairing-section');detail.element.open=true;await detail.trigger('toggle');await flushPromises()
  await wrapper.get('input[type=url]').setValue('https://127.0.0.1')
  await wrapper.get('.pairing-form').trigger('submit');await flushPromises()
  expect(api.issueMobilePairing).toHaveBeenCalledWith('https://127.0.0.1','莲莲控制台')
  expect(wrapper.get('.pairing-code svg').attributes('viewBox')).toMatch(/^0 0 \d+ \d+$/)
  expect(wrapper.get('.fingerprint').text().replace(/ /g,'')).toBe(pairing.fingerprint)
  expect(wrapper.get('.pairing-code').text()).toContain('自动获取配对编号与截止时间')
  expect(JSON.parse(wrapper.get('textarea').element.value).code).toBe(pairing.code)
  expect(localStorage.length).toBe(0)
  hidden=true;document.dispatchEvent(new Event('visibilitychange'));await nextTick()
  expect(wrapper.find('.pairing-code').exists()).toBe(false)
  hidden=false;document.dispatchEvent(new Event('visibilitychange'));await flushPromises()
  expect(wrapper.text()).not.toContain(pairing.code)
  await click('取消待用码')
  expect(api.cancelMobilePairing).toHaveBeenCalledWith(pairing.pairingId)
})

test('公网没有配对入口，撤销二次确认后复核管理员，失败保留原设备',async()=>{
  data.canPair=false
  await open()
  expect(wrapper.find('.pairing-section').exists()).toBe(false)
  const confirm=jest.spyOn(window,'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  await click('撤销设备')
  expect(api.revokeMobile).not.toHaveBeenCalled()
  api.revokeMobile.mockResolvedValueOnce({ok:false,code:'ADMIN_REQUIRED'}).mockResolvedValueOnce({ok:false,data:{message:'无法写入'}})
  await click('撤销设备')
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('手机 A'))
  await admin.mock.calls[0][1]();await flushPromises()
  expect(wrapper.text()).toContain('无法写入')
  expect(wrapper.text()).toContain('已授权')
  expect(api.revokeMobile).toHaveBeenCalledTimes(2)
})

test('撤销审计区分发起手机、撤销目标和旧设备迁移动作',async()=>{
  const actor={...device,id:'a'.repeat(64),name:'协作手机'}
  data.devices.push(actor)
  data.audits=[
    {event:'device.revoked',ok:true,at:Date.now(),actorId:actor.id,deviceId:device.id,source:'192.0.2.2'},
    {event:'migration.completed',ok:true,at:Date.now(),deviceId:actor.id,source:'192.0.2.3'},
  ]
  await open()
  const rows=wrapper.findAll('.audit-row')
  expect(rows[0].text()).toContain('协作手机 · aaaaaaaa')
  expect(rows[0].text()).toContain('手机 A · dddddddd')
  expect(rows[1].text()).toContain('旧设备已迁入')
  expect(rows[1].text()).not.toContain(actor.id)
})

test('离开后的迟到配对不会显示，所有设备轮询停止',async()=>{
  await open()
  const details=wrapper.get('.pairing-section');details.element.open=true;await details.trigger('toggle');await flushPromises()
  let finish
  api.issueMobilePairing.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
  await wrapper.get('.pairing-form').trigger('submit')
  active.value=false;await nextTick()
  const reads=api.fetchMobile.mock.calls.length
  finish(ok({pairing}));await flushPromises()
  await jest.advanceTimersByTimeAsync(60000)
  expect(api.fetchMobile).toHaveBeenCalledTimes(reads)
  active.value=true;await nextTick();await flushPromises()
  expect(wrapper.find('.pairing-code').exists()).toBe(false)
})
