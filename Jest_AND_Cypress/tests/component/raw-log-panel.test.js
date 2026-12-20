import { flushPromises, mount } from '@vue/test-utils'
import { KeepAlive, defineComponent, h, nextTick, ref } from 'vue'
import LogPanel from '../../../packages/koishi-plugin-dashboard/frontend/src/components/LogPanel.vue'
import * as api from '../../../packages/koishi-plugin-dashboard/frontend/src/api'

jest.mock('../../../packages/koishi-plugin-dashboard/frontend/src/api', () => ({
  fetchLogs: jest.fn(), fetchLoggingConfig: jest.fn(), saveLoggingConfig: jest.fn(),
}))

const first = { id: 17, level: 'I', module: 'koishi', time: '19:20:21', message: '已连接', text: '[I] 已连接' }
const second = { id: 56, level: 'E', module: 'onebot', time: '19:20:22', message: '连接中断', text: '[E] 连接中断' }
const page = (entries, extra = {}) => ({ ok: true, data: { entries, total: entries.length, filterKey: 'key', lastId: entries.at(-1)?.id, ...extra } })
const active = ref(true)
const host = defineComponent({ setup: () => () => h(KeepAlive, null, () => active.value ? h(LogPanel) : null) })
let wrapper
const admin = jest.fn()
const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] })
  jest.resetAllMocks()
  active.value = true
  api.fetchLogs.mockResolvedValue(page([first]))
  api.fetchLoggingConfig.mockResolvedValue({ ok: true, data: { config: {enabled:false} } })
  Object.defineProperty(navigator, 'clipboard', { configurable:true, value:{ writeText:jest.fn().mockResolvedValue(undefined) } })
})
afterEach(() => {
  wrapper?.unmount()
  jest.useRealTimers()
  if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
  else delete navigator.clipboard
})

async function open() {
  wrapper = mount(host, { global:{ provide:{ showAdminDialog:admin } } })
  await flushPromises()
}

test('原始日志保留过滤、行号游标、增量去重、复制及暂停', async () => {
  await open()
  expect(wrapper.text()).toContain('已连接')
  expect(api.fetchLogs.mock.calls[0][0]).toMatchObject({limit:200, module:'all', levels:['I','W','E','D'], since:''})
  api.fetchLogs.mockResolvedValueOnce(page([first,second], {newEntries:[first,second],newCount:1}))
  await jest.advanceTimersByTimeAsync(5000)
  expect(api.fetchLogs.mock.calls[1][0]).toMatchObject({since:17,filterKey:'key'})
  expect(wrapper.findAll('.log-line')).toHaveLength(2)
  await wrapper.get('[title="复制当前结果"]').trigger('click')
  expect(navigator.clipboard.writeText).toHaveBeenCalledWith('[I] 已连接\n[E] 连接中断')
  await wrapper.get('input[placeholder="关键词"]').setValue('连接')
  await wrapper.get('input[placeholder="关键词"]').trigger('keyup.enter')
  await flushPromises()
  expect(api.fetchLogs.mock.calls.at(-1)[0]).toMatchObject({since:'',filterKey:'',q:'连接'})
  await wrapper.findAll('.check-pill input')[0].setValue(true)
  await flushPromises()
  expect(api.fetchLogs.mock.calls.at(-1)[0]).toMatchObject({errorsOnly:1})
  await wrapper.get('[title="暂停自动刷新"]').trigger('click')
  const count=api.fetchLogs.mock.calls.length
  await jest.advanceTimersByTimeAsync(30000)
  expect(api.fetchLogs).toHaveBeenCalledTimes(count)
})

test('在途刷新不能覆盖新条件，离开后迟到响应不能重新启动轮询', async () => {
  await open()
  let resolve
  api.fetchLogs.mockImplementationOnce(()=>new Promise(done=>{resolve=done}))
  await jest.advanceTimersByTimeAsync(5000)
  const signal=api.fetchLogs.mock.calls.at(-1)[1]
  api.fetchLogs.mockResolvedValueOnce(page([second]))
  await wrapper.get('input[placeholder="关键词"]').setValue('中断')
  await wrapper.get('input[placeholder="关键词"]').trigger('keyup.enter')
  expect(signal.aborted).toBe(true)
  resolve(page([first]))
  await flushPromises()
  expect(wrapper.text()).toContain('连接中断')
  expect(wrapper.text()).not.toContain('已连接')
  api.fetchLogs.mockImplementationOnce(()=>new Promise(done=>{resolve=done}))
  await jest.advanceTimersByTimeAsync(5000)
  active.value=false
  await nextTick()
  expect(api.fetchLogs.mock.calls.at(-1)[1].aborted).toBe(true)
  const count=api.fetchLogs.mock.calls.length
  resolve(page([first]))
  await flushPromises()
  await jest.advanceTimersByTimeAsync(30000)
  expect(api.fetchLogs).toHaveBeenCalledTimes(count)
})

test('调试开关保留管理员复核，离开缓存页面停止刷新', async () => {
  await open()
  api.saveLoggingConfig.mockResolvedValueOnce({ok:false,code:'ADMIN_REQUIRED'}).mockResolvedValueOnce({ok:true,data:{config:{enabled:true}}})
  await wrapper.findAll('.check-pill input')[1].setValue(true)
  await flushPromises()
  expect(admin).toHaveBeenCalledWith('修改调试日志开关需要管理员密码',expect.any(Function))
  await admin.mock.calls[0][1]()
  expect(api.saveLoggingConfig).toHaveBeenLastCalledWith({enabled:true})
  await flushPromises()
  active.value=false
  await nextTick()
  const count=api.fetchLogs.mock.calls.length
  await jest.advanceTimersByTimeAsync(30000)
  expect(api.fetchLogs).toHaveBeenCalledTimes(count)
  active.value=true
  await nextTick()
  await jest.advanceTimersByTimeAsync(10000)
  expect(api.fetchLogs.mock.calls.length).toBeGreaterThan(count)
})
