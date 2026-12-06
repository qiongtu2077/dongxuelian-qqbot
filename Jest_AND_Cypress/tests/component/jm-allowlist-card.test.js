import { flushPromises, mount } from '@vue/test-utils'
import JmAllowlistCard from '../../../packages/koishi-plugin-dashboard/frontend/src/components/JmAllowlistCard.vue'
import * as dashboardApi from '../../../packages/koishi-plugin-dashboard/frontend/src/api'

jest.mock('../../../packages/koishi-plugin-dashboard/frontend/src/api', () => ({
  fetchJmAllowlist: jest.fn(), addJmAllowAccount: jest.fn(), removeJmAllowAccount: jest.fn(),
}))

const mountCard = () => mount(JmAllowlistCard, { global: { provide: { showAdminDialog: jest.fn() } } })

describe('私聊提取 JM 允许账号', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    dashboardApi.fetchJmAllowlist.mockResolvedValue({ ok: true, data: { ok: true, accounts: ['20002'] } })
    dashboardApi.addJmAllowAccount.mockImplementation(async id => ({ ok: true, data: { ok: true, accounts: ['20002', id], message: '账号已添加' } }))
    dashboardApi.removeJmAllowAccount.mockResolvedValue({ ok: true, data: { ok: true, accounts: [], message: '账号已移除' } })
  })

  test('显示服务器返回的允许账号，无效输入不能提交', async () => {
    const wrapper = mountCard()
    await flushPromises()
    expect(wrapper.findAll('.jm-allowlist-number').map(row => row.text())).toEqual(['20002'])
    expect(wrapper.text()).not.toContain('暂无允许的账号')
    for (const value of ['', '1234', '01234', '10001x']) {
      await wrapper.find('#jm-allowlist-account').setValue(value)
      expect(wrapper.find('.jm-allowlist-editor button').element.disabled).toBe(true)
    }
    expect(dashboardApi.addJmAllowAccount).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  test('有效 QQ 号提交后以服务器列表为准并清空输入', async () => {
    const wrapper = mountCard()
    await flushPromises()
    await wrapper.find('#jm-allowlist-account').setValue('30003')
    await wrapper.find('.jm-allowlist-editor').trigger('submit')
    await flushPromises()
    expect(dashboardApi.addJmAllowAccount).toHaveBeenCalledWith('30003')
    expect(wrapper.findAll('.jm-allowlist-number').map(row => row.text())).toEqual(['20002', '30003'])
    expect(wrapper.find('#jm-allowlist-account').element.value).toBe('')
    expect(wrapper.text()).toContain('账号已添加')
    await wrapper.find('#jm-allowlist-account').setValue('20002')
    await wrapper.find('.jm-allowlist-editor').trigger('submit')
    await flushPromises()
    expect(dashboardApi.addJmAllowAccount).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('该账号已在允许列表中')
    wrapper.unmount()
  })

  test('需要管理员密码时弹出验证，验证后按原输入重试', async () => {
    const showAdminDialog = jest.fn()
    dashboardApi.addJmAllowAccount.mockResolvedValueOnce({ ok: false, code: 'ADMIN_REQUIRED', data: { code: 'ADMIN_REQUIRED' } })
    const wrapper = mount(JmAllowlistCard, { global: { provide: { showAdminDialog } } })
    await flushPromises()
    await wrapper.find('#jm-allowlist-account').setValue('30003')
    await wrapper.find('.jm-allowlist-editor').trigger('submit')
    await flushPromises()
    expect(showAdminDialog).toHaveBeenCalledTimes(1)
    expect(wrapper.find('#jm-allowlist-account').element.value).toBe('30003')
    showAdminDialog.mock.calls[0][1]()
    await flushPromises()
    expect(dashboardApi.addJmAllowAccount).toHaveBeenCalledTimes(2)
    expect(wrapper.findAll('.jm-allowlist-number').map(row => row.text())).toEqual(['20002', '30003'])
    wrapper.unmount()
  })

  test('删除前确认，保存失败保留列表并显示原因', async () => {
    const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true)
    dashboardApi.removeJmAllowAccount.mockResolvedValueOnce({ ok: false, data: { message: '磁盘写入失败' } })
    const wrapper = mountCard()
    await flushPromises()
    await wrapper.find('button[aria-label="删除 20002"]').trigger('click')
    expect(dashboardApi.removeJmAllowAccount).not.toHaveBeenCalled()
    await wrapper.find('button[aria-label="删除 20002"]').trigger('click')
    await flushPromises()
    expect(dashboardApi.removeJmAllowAccount).toHaveBeenCalledWith('20002')
    expect(wrapper.text()).toContain('磁盘写入失败')
    expect(wrapper.findAll('.jm-allowlist-number').map(row => row.text())).toEqual(['20002'])
    await wrapper.find('button[aria-label="删除 20002"]').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.jm-allowlist-number')).toHaveLength(0)
    expect(wrapper.text()).toContain('账号已移除')
    confirm.mockRestore()
    wrapper.unmount()
  })

  test('读取失败时禁用编辑并提供重新加载', async () => {
    dashboardApi.fetchJmAllowlist.mockResolvedValueOnce({ ok: false, data: { message: '文件损坏' } })
    const wrapper = mountCard()
    await flushPromises()
    expect(wrapper.text()).toContain('文件损坏')
    expect(wrapper.find('#jm-allowlist-account').element.disabled).toBe(true)
    dashboardApi.fetchJmAllowlist.mockResolvedValue({ ok: true, data: { ok: true, accounts: ['20002'] } })
    await wrapper.findAll('button').at(wrapper.findAll('button').length - 1).trigger('click')
    await flushPromises()
    expect(wrapper.find('#jm-allowlist-account').element.disabled).toBe(false)
    expect(wrapper.findAll('.jm-allowlist-number').map(row => row.text())).toEqual(['20002'])
    wrapper.unmount()
  })
})
