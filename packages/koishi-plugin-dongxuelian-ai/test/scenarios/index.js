const command = require('./command.test')
const statusConnectivity = require('./status-connectivity.test')
const modelDiagnostics = require('./model-diagnostics.test')
const messageTrace = require('./message-trace.test')
const messageTraceDelivery = require('./message-trace-delivery.test')
const modelQuota = require('./model-quota.test')
const retaliation = require('./retaliation.test')
const githubPreview = require('./github-preview.test')
const essence = require('./essence.test')
const chat = require('./chat.test')
const repeat = require('./repeat.test')
const participation = require('./participation.test')
const slOnebotReconnect = require('./sl-onebot-reconnect.test')
const sticker = require('./sticker.test')
const sensitive = require('./sensitive.test')
const fallback = require('./fallback.test')
const modelThinking = require('./model-thinking.test')
const forward = require('./forward.test')
const forwardImages = require('./forward-images.test')
const vision = require('./vision.test')
const random = require('./random.test')
const persistence = require('./persistence.test')
const concurrency = require('./concurrency.test')
const chatBudget = require('./chat-budget.test')
const chatBudgetRecord = require('./chat-budget-record.test')
const chatBudgetCancellation = require('./chat-budget-cancellation.test')
const setup = require('./setup.test')
const personaPrompt = require('./persona-prompt.test')
const personaRegression = require('./persona-regression.test')
const sendGuard = require('./send-guard.test')
const agentPhase3 = require('./agent-phase3.test')
const e2eSimulation = require('./e2e-simulation.test')
const autoMemory = require('./auto-memory.test')
const skillMarket = require('./skill-market.test')
const voiceTts = require('./voice-tts.test')
const rareVoice = require('./rare-voice.test')
const file = require('./file.test')
const deployer = require('./deployer.test')
const botRegression = require('./bot-regression.test')
const todayCache = require('./today-cache.test')

const SCENARIOS = [
  command,
  statusConnectivity,
  modelDiagnostics,
  messageTrace,
  messageTraceDelivery,
  modelQuota,
  retaliation,
  githubPreview,
  essence,
  chat,
  repeat,
  participation,
  slOnebotReconnect,
  sticker,
  sensitive,
  fallback,
  modelThinking,
  forward,
  forwardImages,
  vision,
  random,
  persistence,
  concurrency,
  chatBudget,
  chatBudgetRecord,
  chatBudgetCancellation,
  setup,
  personaPrompt,
  personaRegression,
  sendGuard,
  agentPhase3,
  e2eSimulation,
  autoMemory,
  skillMarket,
  voiceTts,
  rareVoice,
  file,
  deployer,
  botRegression,
  todayCache,
]

async function runScenarioTests(t) {
  for (const scenario of SCENARIOS) {
    await scenario.run(t)
  }
}

module.exports = { runScenarioTests }
