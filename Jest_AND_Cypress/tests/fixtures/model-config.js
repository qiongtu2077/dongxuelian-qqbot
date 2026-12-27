// 组件集成测试和浏览器测试使用同一份四能力配置。
export const abilities = { text: '文字', vision: '识图', 'voice-asr': '语音识别', 'voice-tts': '语音合成' }
export const provider = { id: 'openai', name: '示例供应商', discoveryAvailable: true, supportedCapabilities: Object.keys(abilities) }

// 构造当前接口的脱敏响应，每项能力使用独立的已保存模型。
export function modelConfig() {
  const capabilities = Object.keys(abilities)
  const models = capabilities.map(capability => ({ id: `${capability}-main`, name: `${capability}-main`, capabilities: [capability] }))
  models.push({ id: 'text-backup', name: 'text-backup', capabilities: ['text'] })
  return {
    version: 1, capabilities,
    providers: { openai: { key: { configured: true, prefix: '****' }, models } },
    priorities: Object.fromEntries(capabilities.map(capability => [capability, [{ provider: 'openai', model: `${capability}-main` }]])),
  }
}
