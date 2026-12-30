import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { api, getErrorMessage, setAdminToken, storedAdminRecord, verifyAdmin } from './api/client'
import { ChatPage } from './ChatPage'
import { useAgentData, type AgentData, type TabId } from './use-agent-data'
import type {
  AgentConfigResponse,
  AgentCronDraft,
  AgentCronEntry,
  AgentCronHistoryEntry,
  AgentEnvResponse,
  AgentPersonaConfig,
  AgentPersonaEntry,
  AgentPlan,
  AgentPushLogEntry,
  AgentQueueStats,
  AgentRuntimeConfig,
  AgentSessionSummary,
  AgentShellGuardResponse,
  AgentStats,
  AgentToolDetailStats,
  AgentWorkspaceFileItem,
  AgentWorkspaceFilePreview,
  PendingToolListItem,
} from './api/types'
import { applyTheme, THEME_KEY } from '../../koishi-plugin-dashboard/frontend/src/shared/theme'
import { symbols } from '../../koishi-plugin-dashboard/frontend/src/shared/icons'
import '../../koishi-plugin-dashboard/frontend/src/shared/theme.css'
import './styles.css'
import '../../koishi-plugin-dashboard/frontend/src/shared/lian-frame.css'
import './lianlian.css'

applyTheme('lianlian')
window.addEventListener('storage', event => { if (event.key === THEME_KEY || event.key === null) applyTheme('lianlian') })

type SelectOption = {
  value: string
  label: string
  disabled?: boolean
}

function SelectBox({ value, options, onChange, className = '' }: { value: string; options: SelectOption[]; onChange: (value: string) => void; className?: string }) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const selected = options.find(option => option.value === value)
  function pick(option: SelectOption) {
    if (option.disabled) return
    onChange(option.value)
    setOpen(false)
  }
  return (
    <div className={`select-box ${className}`} ref={wrapRef} tabIndex={0} onBlur={event => {
      if (!wrapRef.current?.contains(event.relatedTarget as Node | null)) setOpen(false)
    }}>
      <button className="select-trigger" type="button" onClick={() => setOpen(!open)}>
        <span>{selected?.label || '请选择'}</span>
        <span className={`select-arrow ${open ? 'open' : ''}`}>⌄</span>
      </button>
      {open && (
        <div className="select-menu" role="listbox">
          {options.map(option => (
            <button
              key={option.value}
              className={`select-option ${option.value === value ? 'active' : ''}`}
              type="button"
              disabled={option.disabled}
              onMouseDown={event => event.preventDefault()}
              onClick={() => pick(option)}
            >
              {option.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

const tabs: Array<{ id: TabId; label: string; group: string }> = [
  { id: 'chat', label: '聊天', group: '主功能' },
  { id: 'inbox', label: '收件箱', group: '主功能' },
  { id: 'plans', label: '计划', group: '控制' },
  { id: 'cron', label: '定时任务', group: '控制' },
  { id: 'personas', label: '人格', group: '工作区' },
  { id: 'files', label: '文件', group: '工作区' },
  { id: 'skills', label: '技能', group: '工作区' },
  { id: 'tools', label: '工具', group: '工作区' },
  { id: 'stats', label: '智能体统计', group: '工作区' },
  { id: 'runtime', label: '运行配置', group: '设置' },
  { id: 'model', label: '模型', group: '设置' },
  { id: 'env', label: '环境变量', group: '设置' },
  { id: 'security', label: '安全', group: '设置' },
]

const tabIcons: Record<TabId, keyof typeof symbols> = {
  chat: 'chat', inbox: 'inbox', plans: 'list', cron: 'clock', personas: 'person',
  files: 'folder', skills: 'spark', tools: 'tool', stats: 'bars', runtime: 'sliders',
  model: 'chip', env: 'key', security: 'shield',
}

type AgentConfigSetter = AgentData['setConfig']

/** Directs users with a missing or expired access token to Dashboard login. */
function AccessGate() {
  return (
    <main className="gate">
      <section className="gate-panel">
        <div className="brand-mark">莲</div>
        <h1>莲莲 Agent</h1>
        <p>请先登录 Dashboard，再进入 Agent 工作台。</p>
        <a href="/dashboard/">登录 Dashboard</a>
      </section>
    </main>
  )
}

// 首次登录和过期复核共用同一份表单，输入和错误只在本次挂载期间保留。
function AdminPasswordForm({ action, onVerified }: { action: string; onVerified: () => void }) {
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState('')

  // 管理员复核只更新管理员令牌，普通访问凭据由 Dashboard 登录流程维护。
  async function submit(event: React.FormEvent) {
    event.preventDefault()
    const result = await verifyAdmin(password)
    if (result?.ok && result.token) {
      setAdminToken(result.token)
      onVerified()
    } else {
      setMessage(result?.message || '管理员验证失败')
    }
  }

  return (
    <>
      <form onSubmit={submit}>
        <input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="管理员密码" autoFocus />
        <button type="submit">{action}</button>
      </form>
      {message && <span className="form-error">{message}</span>}
    </>
  )
}

// 首次进入或关闭过期弹窗后展示独立验证页。
function AdminGate({ onVerified }: { onVerified: () => void }) {
  return (
    <main className="gate">
      <section className="gate-panel">
        <div className="brand-mark">莲</div>
        <h1>莲莲 Agent</h1>
        <p>需要管理员权限进入 Agent 工作台。</p>
        <AdminPasswordForm action="进入" onVerified={onVerified} />
      </section>
    </main>
  )
}

/** 在真实管理员验证到期时打开原生模态窗口。 */
function AdminDialog({ onVerified, onCancel }: { onVerified: () => void; onCancel: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  return (
    <dialog className="admin-dialog-card" ref={dialog} aria-labelledby="agent-admin-title" onCancel={event => { event.preventDefault(); onCancel() }}>
        <div className="brand-mark">莲</div>
        <h2 id="agent-admin-title">管理员密码已过期</h2>
        <p>请重新输入管理员密码以继续操作。</p>
        <AdminPasswordForm action="验证" onVerified={onVerified} />
        <button type="button" className="secondary" onClick={onCancel}>取消</button>
    </dialog>
  )
}

/** 同一导航树在桌面展开，在手机使用可关闭的分组菜单。 */
function Sidebar({ active, setActive, version }: { active: TabId; setActive: (id: TabId) => void; version: string }) {
  const groups = useMemo(() => Array.from(new Set(tabs.map(tab => tab.group))), [])
  const [expanded, setExpanded] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  return (
    <aside className={expanded ? "sidebar menu-open" : "sidebar"} onKeyDown={event => { if (event.key === "Escape" && expanded) { setExpanded(false); toggle.current?.focus() } }}>
      <div className="sidebar-brand">
        <div className="brand-mark">莲</div>
        <div>
          <strong>莲莲 Agent</strong>
          <span>v{version || '1.1.5'}</span>
        </div>
      </div>
      <button ref={toggle} className="mobile-nav-trigger secondary" aria-controls="agent-navigation" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? "收起导航" : "功能导航"}</button>
      <div id="agent-navigation">
      {groups.map(group => (
        <nav key={group} className="nav-group" aria-label={group}>
          <p>{group}</p>
          {tabs.filter(tab => tab.group === group).map(tab => (
            <button key={tab.id} className={active === tab.id ? 'active' : ''} aria-current={active === tab.id ? 'page' : undefined} onClick={() => { setActive(tab.id); setExpanded(false); if (expanded) toggle.current?.focus() }}>
              <svg className="nav-symbol" viewBox="0 0 24 24" aria-hidden="true"><path d={symbols[tabIcons[tab.id]]}/></svg>
              {tab.label}
            </button>
          ))}
        </nav>
      ))}
      </div>
    </aside>
  )
}

/** 展示当前工作台栏目及其真实操作。 */
function Topbar({ label, onRefresh, loading, canExport }: { label: string; onRefresh: () => void; loading: boolean; canExport: boolean }) {
  return (
    <header className="topbar">
      <div className="agent-art" aria-hidden="true" style={{ backgroundImage: 'url(/dashboard/backgrounds/lian.webp)' }} />
      <div className="agent-title">
        <span aria-hidden="true">LIANBOARD · AGENT</span>
        <h1>{label}</h1>
      </div>
      <div className="top-actions">
        <a href="/dashboard/" title="返回 Dashboard">Dashboard</a>
        <button className="secondary" disabled={!canExport} onClick={async () => {
          const r = await api.getConfig()
          if (r.ok) {
            const blob = new Blob([JSON.stringify(r.data, null, 2)], { type: 'application/json' })
            const url = URL.createObjectURL(blob)
            const a = document.createElement('a')
            a.href = url; a.download = 'agent-config.json'; a.click()
            URL.revokeObjectURL(url)
          }
        }}>配置 JSON</button>
        <button onClick={onRefresh} disabled={loading}>{loading ? '刷新中' : '刷新'}</button>
      </div>
    </header>
  )
}

/** Shows approvals and the completed result of a confirmed background tool. */
function InboxPage({ pending, pushLog, refresh }: { pending: PendingToolListItem[]; pushLog: AgentPushLogEntry[]; refresh: () => void }) {
  const [message, setMessage] = useState('')
  const [confirming, setConfirming] = useState('')
  const confirmationRef = useRef<AbortController | null>(null)
  useEffect(() => () => { confirmationRef.current?.abort() }, [])
  /** Prevents duplicate approval and waits for its actual tool result. */
  async function confirm(id: string) {
    if (confirmationRef.current) return
    const controller = new AbortController()
    confirmationRef.current = controller
    setConfirming(id)
    setMessage('执行中...')
    try {
      const result = await api.confirm(id, controller.signal)
      if (controller.signal.aborted) return
      setMessage(result.data?.reply || result.message || '工具确认已完成')
      refresh()
    } catch (error: unknown) {
      if (!controller.signal.aborted) setMessage(getErrorMessage(error))
    } finally {
      if (!controller.signal.aborted) setConfirming('')
      confirmationRef.current = null
    }
  }
  async function reject(id: string) { await api.reject(id); refresh() }
  return (
    <div className="page-grid two">
      <section className="panel">
        <h2>审批</h2>
        {message && <p role="status">{message}</p>}
        {!pending.length && <div className="empty">暂无待审批项</div>}
        {pending.map(item => (
          <div className="approval-card" key={item.id}>
            <div>
              <strong>{item.toolName}</strong>
              <span>{item.channel}:{item.channelKey} / {item.userId}</span>
            </div>
            <p>{item.argsSummary}</p>
            <div className="row-actions">
              <button disabled={!!confirming} onClick={() => confirm(item.id)}>{confirming === item.id ? '执行中' : '确认'}</button>
              <button disabled={!!confirming} className="secondary" onClick={() => reject(item.id)}>拒绝</button>
            </div>
          </div>
        ))}
      </section>
      <section className="panel">
        <h2>推送消息</h2>
        {!pushLog.length && <div className="empty">暂无推送记录</div>}
        {pushLog.map((item, index) => (
          <div className="log-row" key={index}>
            <strong>{item.ok ? '成功' : '失败'} · {item.reason}</strong>
            <span>{item.channelKey} · {new Date(item.at).toLocaleString()}</span>
            <p>{item.preview || item.error}</p>
          </div>
        ))}
      </section>
    </div>
  )
}

function ToolsPage({ data, setConfig, refresh }: { data: AgentData; setConfig: AgentConfigSetter; refresh: () => void }) {
  const config = data.config?.config
  const tools = data.config?.tools || []
  async function toggle(toolName: string, channel: 'qq' | 'dashboard', enabled: boolean) {
    if (!data.config || !config) return
    const next = structuredClone(config)
    if (!next.channels[channel]) next.channels[channel] = {}
    if (!next.channels[channel].tools) next.channels[channel].tools = {}
    next.channels[channel].tools[toolName] = enabled
    setConfig({ ...data.config, config: next })
    await api.saveConfig({ config: next, mode: data.config?.mode })
    refresh()
  }
  return (
    <section className="panel">
      <div className="section-head">
        <h2>内置工具</h2>
        <span>{tools.length} 个工具</span>
      </div>
      <div className="card-grid">
        {tools.map(tool => (
          <article className="tool-card" key={tool.name}>
            <div className="tool-icon">{tool.name.slice(0, 2)}</div>
            <h3>{tool.name}</h3>
            <p>{tool.description}</p>
            <div className="tags">
              {tool.dangerous && <span className="tag danger">危险</span>}
              {tool.external && <span className="tag">外部网络</span>}
              {tool.write && <span className="tag warn">写入</span>}
              {tool.readOnly && <span className="tag ok">只读</span>}
            </div>
            {tool.name === 'execute_shell' && <span className="shell-note">Shell Guard 已启用</span>}
            <label><input type="checkbox" checked={!!config?.channels?.qq?.tools?.[tool.name]} onChange={e => toggle(tool.name, 'qq', e.target.checked)} /> QQ</label>
            <label><input type="checkbox" checked={!!config?.channels?.dashboard?.tools?.[tool.name]} onChange={e => toggle(tool.name, 'dashboard', e.target.checked)} /> Dashboard</label>
          </article>
        ))}
      </div>
    </section>
  )
}

function SkillsPage({ data, setConfig, refresh }: { data: AgentData; setConfig: AgentConfigSetter; refresh: () => void }) {
  const config = data.config?.config
  const skills = data.config?.skills || []
  async function toggle(skillName: string, enabled: boolean) {
    if (!data.config || !config) return
    const next = structuredClone(config)
    const current = new Set(Array.isArray(next.enabledSkills) ? next.enabledSkills : [])
    if (enabled) current.add(skillName)
    else current.delete(skillName)
    next.enabledSkills = Array.from(current)
    setConfig({ ...data.config, config: next })
    await api.saveConfig({ config: next, mode: data.config?.mode })
    refresh()
  }
  return (
    <section className="panel">
      <div className="section-head">
        <h2>技能</h2>
        <span>{skills.length} 个实用 Skill</span>
      </div>
      <div className="card-grid">
        {(skills || []).map(skill => (
          <article className="skill-card" key={skill.name}>
            <h3>{skill.name}</h3>
            <p>{skill.description || '无描述'}</p>
            <div className="tags">
              <span className={config?.enabledSkills?.includes(skill.name) ? 'tag ok' : 'tag'}>{config?.enabledSkills?.includes(skill.name) ? '已启用' : '已禁用'}</span>
              <span className="tag">{skill.kind || 'skill'}</span>
              {(skill.references?.length || 0) > 0 && <span className="tag">参考 {skill.references?.length || 0}</span>}
            </div>
            <label className="switch-row">
              <input type="checkbox" checked={!!config?.enabledSkills?.includes(skill.name)} onChange={event => toggle(skill.name, event.target.checked)} />
              <span>注入轻量索引，允许 Agent 按需读取</span>
            </label>
          </article>
        ))}
      </div>
    </section>
  )
}

function PersonasPage({ personas, persona, setPersona, refresh }: { personas: AgentPersonaEntry[]; persona: AgentPersonaConfig | null; setPersona: (value: AgentPersonaConfig) => void; refresh: () => void }) {
  const current = persona?.dashboardPersona || ''
  const inherit = persona?.qqInheritChatPersona !== false
  const [message, setMessage] = useState('')
  async function save(nextName: string, nextInherit = inherit) {
    const result = await api.savePersona({ dashboardPersona: nextName, qqInheritChatPersona: nextInherit })
    if (result.ok) {
      setPersona(result.data?.persona || { dashboardPersona: nextName, qqInheritChatPersona: nextInherit })
      setMessage('人格已更新')
      window.dispatchEvent(new CustomEvent('agent-console-persona-changed', { detail: { dashboardPersona: nextName } }))
      refresh()
    } else {
      setMessage(result.message || result.data?.message || '人格更新失败')
      if (result.code === 'AUTH_REQUIRED' || result.code === 'ADMIN_REQUIRED') refresh()
    }
  }
  return (
    <section className="panel">
      <div className="section-head">
        <h2>人格</h2>
        <span>{current || '默认（东雪莲）'}</span>
      </div>
      <div className="setting-grid">
        <label>
          <span>QQ 继承聊天人格</span>
          <input type="checkbox" checked={inherit} onChange={e => save(current, e.target.checked)} />
        </label>
      </div>
      <div className="row-actions">
        <button className={!current ? 'active' : ''} onClick={() => save('')}>默认人格</button>
      </div>
      {message && <span className="form-error">{message}</span>}
      <div className="card-grid">
        {(personas || []).map(item => (
          <article className={'skill-card persona-card ' + (current === item.name ? 'selected' : '')} key={item.name}>
            <h3>{item.name}</h3>
            <p>{item.description || '无描述'}</p>
            <div className="tags">
              {item.lore && <span className="tag">{item.lore}</span>}
              <span className={current === item.name ? 'tag ok' : 'tag'}>{current === item.name ? 'Console 使用中' : '可选'}</span>
            </div>
            <button onClick={() => save(item.name)} disabled={current === item.name}>设为 Console 人格</button>
          </article>
        ))}
      </div>
    </section>
  )
}

function FilesPage({ roots }: { roots: string[] }) {
  const [root, setRoot] = useState('')
  const [query, setQuery] = useState('')
  const [files, setFiles] = useState<AgentWorkspaceFileItem[]>([])
  const [preview, setPreview] = useState<AgentWorkspaceFilePreview | null>(null)
  const [draft, setDraft] = useState({ name: '', content: '' })
  const [message, setMessage] = useState('')
  async function loadFiles(nextRoot = root, nextQuery = query) {
    const result = await api.files(nextRoot, nextQuery)
    if (result.ok) {
      setFiles(result.data?.files || [])
      setRoot(result.data?.root || nextRoot || roots[0] || '')
      setMessage('')
    } else {
      setMessage(result.message || result.data?.message || '文件列表读取失败')
    }
  }
  /** Opens a directory or loads a file preview for the workspace browser. */
  async function openFile(file: AgentWorkspaceFileItem) {
    if (file.type === 'dir') return loadFiles(file.path, '')
    const result = await api.filePreview(file.path)
    if (result.ok) setPreview(result.data?.file ?? null)
    else setMessage(result.message || result.data?.message || '预览失败')
  }
  async function upload() {
    if (!draft.name.trim()) return
    const result = await api.fileUpload({ root: root || roots[0], name: draft.name, content: draft.content })
    if (result.ok) {
      setDraft({ name: '', content: '' })
      setMessage('上传完成')
      loadFiles()
    } else {
      setMessage(result.message || result.data?.message || '上传失败')
    }
  }
  /** 手机由系统选择位置并直接写入文件流，避免大文件在内存中复制多次。 */
  async function downloadFile(file: AgentWorkspaceFilePreview) {
    try {
      const panel = (window as Window & { LianPanel?: { download(name: string, path: string): void } }).LianPanel
      if (panel) {
        panel.download(file.name || 'download', file.path)
        return
      }
      const blob = await api.fileDownload(file.path)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = file.name || 'download'
      document.body.appendChild(link)
      link.click()
      link.remove()
      URL.revokeObjectURL(url)
    } catch (error: unknown) {
      setMessage(getErrorMessage(error, '下载失败'))
    }
  }
  useEffect(() => { loadFiles(roots[0] || '', '') }, [roots.join('|')])
  const rootOptions = useMemo(() => {
    const values = [...(roots || [])]
    if (root && !values.includes(root)) values.push(root)
    return values.map(item => ({ value: item, label: item || '默认根目录' }))
  }, [roots.join('|'), root])
  return (
    <div className="page-grid two">
      <section className="panel">
        <div className="section-head"><h2>文件工作区</h2><span>{files.length} 项</span></div>
        <div className="search-line">
          <SelectBox value={root} options={rootOptions} onChange={value => { setRoot(value); loadFiles(value, query) }} />
          <input placeholder="搜索文件名" value={query} onChange={e => setQuery(e.target.value)} />
          <button onClick={() => loadFiles(root, query)}>刷新</button>
        </div>
        {message && <span className="form-error">{message}</span>}
        <div className="file-list">
          {files.map(file => (
            <button className="file-row file-button" key={file.path} onClick={() => openFile(file)}>
              <strong>{file.type === 'dir' ? '目录' : '文件'} · {file.rel || file.name}</strong>
              <span>{file.size} bytes · {new Date(file.mtimeMs).toLocaleString()} · {file.injectable ? '可注入上下文' : '仅元信息'}</span>
            </button>
          ))}
        </div>
        <div className="upload-box">
          <h3>上传文本</h3>
          <input placeholder="文件名" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} />
          <textarea placeholder="文件内容" value={draft.content} onChange={e => setDraft({ ...draft, content: e.target.value })} />
          <button onClick={upload}>上传</button>
        </div>
      </section>
      <section className="panel preview">
        <h2>预览</h2>
        {!preview && <div className="empty">选择文件后显示 Markdown 或文本预览</div>}
        {preview && (
          <div className="preview-body">
            <div className="section-head">
              <h3>{preview.name}</h3>
              <button className="secondary" onClick={() => downloadFile(preview)}>下载</button>
            </div>
            <p className="muted">{preview.path} · {preview.size} bytes · {new Date(preview.mtimeMs).toLocaleString()}</p>
            {preview.binary ? <div className="empty">二进制文件仅展示元信息</div> : <pre>{preview.content || (preview.truncated ? '文件过大，仅展示元信息' : '')}</pre>}
          </div>
        )}
      </section>
    </div>
  )
}

function PlansPage({ plans, refresh }: { plans: AgentPlan[]; refresh: () => void }) {
  const [goal, setGoal] = useState('')
  const [message, setMessage] = useState('')
  async function createPlan() {
    const text = goal.trim()
    if (!text) return
    const result = await api.createPlan(text)
    if (result.ok && result.data?.plan?.id) {
      const resumed = await api.resumePlan(result.data.plan.id)
      setMessage(resumed.ok ? (resumed.data?.reply || '计划已创建并开始执行') : ('计划已创建，但启动失败：' + (resumed.message || resumed.data?.message || '未知错误')))
    } else {
      setMessage(result.message || result.data?.message || '计划创建失败')
    }
    setGoal('')
    refresh()
  }
  async function abandonPlan(planId: string) {
    const result = await api.abandonPlan(planId)
    setMessage(result.ok ? '计划已放弃' : (result.message || result.data?.message || '计划放弃失败'))
    refresh()
  }
  async function resumePlan(planId: string) {
    const result = await api.resumePlan(planId)
    setMessage(result.ok ? (result.data?.reply || '计划已继续执行') : (result.message || result.data?.message || '计划继续失败'))
    refresh()
  }
  return (
    <section className="panel">
      <div className="section-head"><h2>计划</h2><span>{plans.length} 个</span></div>
      <div className="inline-form">
        <input value={goal} onChange={e => setGoal(e.target.value)} placeholder="多步骤目标" />
        <button onClick={createPlan} disabled={!goal.trim()}>创建计划</button>
      </div>
      {message && <span className="form-error">{message}</span>}
      {!plans.length && <div className="empty">暂无计划</div>}
      <div className="list">
        {plans.map(plan => (
          <article className="plan-card" key={plan.id}>
            <div className="section-head"><h3>{plan.title}</h3><span>{plan.state}</span></div>
            <p>{plan.id} · {plan.channel}:{plan.channelKey}</p>
            <div className="task-list">
              {plan.tasks.map(task => <span key={task.id} className={'task ' + task.state}>{task.id} {task.state}</span>)}
            </div>
            {plan.state === 'executing' && <div className="row-actions"><button onClick={() => resumePlan(plan.id)}>继续</button><button className="secondary" onClick={() => abandonPlan(plan.id)}>放弃</button></div>}
          </article>
        ))}
      </div>
    </section>
  )
}

function CronPage({ crons, history, refresh }: { crons: AgentCronEntry[]; history: AgentCronHistoryEntry[]; refresh: () => void }) {
  const [draft, setDraft] = useState<AgentCronDraft>({ id: '', schedule: '0 20 * * *', type: 'text', prompt: '', targetChannel: '', enabled: true })
  const cronTypeOptions = [
    { value: 'text', label: 'text' },
    { value: 'agent', label: 'agent' },
  ]
  async function create() { await api.createCron(draft); setDraft({ ...draft, id: '', prompt: '' }); refresh() }
  return (
    <div className="page-grid two">
      <section className="panel">
        <h2>定时任务</h2>
        <div className="form-grid">
          <input placeholder="id" value={draft.id} onChange={e => setDraft({ ...draft, id: e.target.value })} />
          <input placeholder="cron" value={draft.schedule} onChange={e => setDraft({ ...draft, schedule: e.target.value })} />
          <input placeholder="目标频道" value={draft.targetChannel} onChange={e => setDraft({ ...draft, targetChannel: e.target.value })} />
          <SelectBox value={draft.type} options={cronTypeOptions} onChange={value => setDraft({ ...draft, type: value })} />
          <textarea placeholder="prompt/text" value={draft.prompt} onChange={e => setDraft({ ...draft, prompt: e.target.value })} />
          <button onClick={create}>创建</button>
        </div>
        {crons.map(cron => (
          <div className="approval-card" key={cron.id}>
            <strong>{cron.id}</strong>
            <span>{cron.schedule} · {cron.type} · {cron.enabled ? '启用' : '停用'}</span>
            <p>{cron.prompt}</p>
            <div className="row-actions"><button onClick={() => api.runCron(cron.id).then(refresh)}>立即运行</button><button className="secondary" onClick={() => api.deleteCron(cron.id).then(refresh)}>删除</button></div>
          </div>
        ))}
      </section>
      <section className="panel">
        <h2>执行记录</h2>
        {history.map((item, index) => <div className="log-row" key={index}><strong>{item.id} · {item.ok ? '成功' : '失败'}</strong><p>{item.result}</p></div>)}
      </section>
    </div>
  )
}

function StatsPage({ stats, queue, sessions }: { stats: AgentStats | null; queue: AgentQueueStats | null; sessions: AgentSessionSummary[] }) {
  const byToolDetail: Record<string, AgentToolDetailStats> = stats?.byToolDetail || {}
  const metrics = [
    ['总会话数', sessions.length],
    ['工具调用数', stats?.total || 0],
    ['成功率', (stats?.successRate || 0) + '%'],
    ['平均耗时', (stats?.avgDurationMs || 0) + 'ms'],
    ['Token 估算', stats?.totalTokens || 0],
    ['队列活跃', queue?.activeCount || 0],
    ['队列等待', queue?.waitingCount || 0],
    ['超时次数', queue?.timeoutCount || 0],
  ]
  return (
    <section className="panel">
      <h2>智能体统计</h2>
      <div className="metric-grid">{metrics.map(([label, value]) => <div className="metric" key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
      <div className="page-grid two">
        <div><h3>按工具</h3>{Object.entries(byToolDetail).map(([name, item]) => <div className="bar-row" key={name}><span>{name}</span><strong>{item.total}</strong></div>)}</div>
        <div><h3>最近会话</h3>{sessions.slice(0, 10).map(session => <div className="bar-row" key={session.id}><span>{session.title}</span><strong>{session.toolCalls}</strong></div>)}</div>
      </div>
    </section>
  )
}

function ModelPage({ config }: { config: AgentConfigResponse | null }) {
  return (
    <section className="panel">
      <h2>模型</h2>
      <div className="metric-grid">
        <div className="metric"><span>Provider</span><strong>跟随 Dashboard</strong></div>
        <div className="metric"><span>QQ 自动路由</span><strong>{config?.config?.autoRoute?.qq?.enabled ? '开启' : '关闭'}</strong></div>
        <div className="metric"><span>Dashboard Agent</span><strong>{config?.config?.channels?.dashboard?.enabled ? '开启' : '关闭'}</strong></div>
      </div>
      <p className="muted">API Key 只显示已配置状态，不在 Agent Console 明文展示。</p>
    </section>
  )
}

function RuntimePage({ data, refresh }: { data: AgentData; refresh: () => void }) {
  const config = data.config?.config
  const [draft, setDraft] = useState<AgentRuntimeConfig | null>(() => config ? structuredClone(config) : null)
  const [message, setMessage] = useState('')
  useEffect(() => { if (config) setDraft(structuredClone(config)) }, [config])
  if (!draft) return <section className="panel"><div className="empty">配置加载中</div></section>
  /** Persists the current runtime configuration draft. */
  async function save() {
    if (!draft) return
    const result = await api.saveConfig({ config: draft, mode: data.config?.mode })
    setMessage(result.ok ? '运行配置已保存' : (result.message || result.data?.message || '保存失败'))
    refresh()
  }
  /** Updates one existing leaf in the runtime configuration draft. */
  function update(path: string[], value: string | number | boolean) {
    if (!draft) return
    const next = structuredClone(draft)
    let cursor = next as unknown as Record<string, unknown>
    for (const key of path.slice(0, -1)) {
      const child = cursor[key]
      if (typeof child !== 'object' || child === null) return
      cursor = child as Record<string, unknown>
    }
    const lastKey = path[path.length - 1]
    if (!lastKey) return
    cursor[lastKey] = value
    setDraft(next)
  }
  return (
    <section className="panel">
      <h2>运行配置</h2>
      <div className="setting-grid">
        <label><span>QQ Agent</span><input type="checkbox" checked={!!draft.channels.qq.enabled} onChange={e => update(['channels', 'qq', 'enabled'], e.target.checked)} /></label>
        <label><span>Dashboard Agent</span><input type="checkbox" checked={!!draft.channels.dashboard.enabled} onChange={e => update(['channels', 'dashboard', 'enabled'], e.target.checked)} /></label>
        <label><span>QQ 自动路由</span><input type="checkbox" checked={!!draft.autoRoute.qq.enabled} onChange={e => update(['autoRoute', 'qq', 'enabled'], e.target.checked)} /></label>
        <label><span>计划模式</span><input type="checkbox" checked={!!draft.planMode.enabled} onChange={e => update(['planMode', 'enabled'], e.target.checked)} /></label>
        <label><span>Cron</span><input type="checkbox" checked={!!draft.cron.enabled} onChange={e => update(['cron', 'enabled'], e.target.checked)} /></label>
        <label><span>Push</span><input type="checkbox" checked={!!draft.push.enabled} onChange={e => update(['push', 'enabled'], e.target.checked)} /></label>
        <label><span>全局并发</span><input type="number" min="1" max="12" value={draft.queue.maxGlobal} onChange={e => update(['queue', 'maxGlobal'], Number(e.target.value))} /></label>
        <label><span>频道并发</span><input type="number" min="1" max="20" value={draft.queue.maxPerChannel} onChange={e => update(['queue', 'maxPerChannel'], Number(e.target.value))} /></label>
        <label><span>用户等待数</span><input type="number" min="0" max="10" value={draft.queue.maxPendingPerUser} onChange={e => update(['queue', 'maxPendingPerUser'], Number(e.target.value))} /></label>
        <label><span>任务超时 ms</span><input type="number" min="5000" value={draft.queue.timeoutMs} onChange={e => update(['queue', 'timeoutMs'], Number(e.target.value))} /></label>
        <label><span>Push 日额度</span><input type="number" min="0" max="100" value={draft.push.dailyLimit} onChange={e => update(['push', 'dailyLimit'], Number(e.target.value))} /></label>
        <label><span>记忆管理员限定</span><input type="checkbox" checked={!!draft.memory.adminOnly} onChange={e => update(['memory', 'adminOnly'], e.target.checked)} /></label>
      </div>
      <div className="row-actions"><button onClick={save}>保存</button></div>
      {message && <span className="form-error">{message}</span>}
    </section>
  )
}

function EnvPage({ env }: { env: AgentEnvResponse | null }) {
  const rows = env?.env || []
  return (
    <section className="panel">
      <h2>环境变量</h2>
      <div className="metric-grid">
        <div className="metric"><span>Provider</span><strong>{env?.runtime?.provider || '未配置'}</strong></div>
        <div className="metric"><span>Model</span><strong>{env?.runtime?.model || '未配置'}</strong></div>
        <div className="metric"><span>API Key</span><strong>{env?.runtime?.apiKeyConfigured ? '已配置' : '未配置'}</strong></div>
        <div className="metric"><span>联网搜索</span><strong>{env?.runtime?.searchEnabled ? '开启' : '关闭'}</strong></div>
      </div>
      <div className="list">
        {rows.map(item => (
          <div className="bar-row" key={item.name}>
            <span>{item.name}</span>
            <strong>{item.configured ? '已配置' : '未配置'} · {item.size} bytes</strong>
          </div>
        ))}
      </div>
    </section>
  )
}

function SecurityPage({ shellGuard, config }: { shellGuard: AgentShellGuardResponse | null; config: AgentConfigResponse | null }) {
  return (
    <section className="panel">
      <h2>安全 / Shell Guard</h2>
      <div className="metric-grid">
        <div className="metric"><span>安全模式</span><strong>{config?.mode || 'config'}</strong></div>
        <div className="metric"><span>规则数</span><strong>{shellGuard?.ruleCount || 0}</strong></div>
        <div className="metric"><span>危险策略</span><strong>{config?.config?.dangerousPolicy || 'confirm'}</strong></div>
      </div>
      <div className="card-grid">
        {(shellGuard?.categories || []).map(category => (
          <article className="skill-card" key={category.category}>
            <h3>{category.label}</h3>
            <p>{category.description}</p>
            <span className="tag danger">{category.count} 条</span>
          </article>
        ))}
      </div>
    </section>
  )
}

/** Renders the authenticated Agent workspace and its access/admin gates. */
function App() {
  const [active, setActive] = useState<TabId>('chat')
  const data = useAgentData(active)
  if (data.auth === 'access') return <AccessGate />
  const hadAdminToken = !!storedAdminRecord()
  if (data.auth === 'admin' && (!hadAdminToken || data.dismissedAdmin)) return <AdminGate onVerified={data.reconnect} />
  const version = data.config?.config?.version || '1.1.5'
  /** Reloads shared runtime config after a configuration write. */
  function refreshConfig() { data.refreshAfterWrite(['config']) }
  return (
    <div className="shell">
      {data.auth === 'admin' && <AdminDialog onVerified={data.reconnect} onCancel={data.dismissAdmin} />}
      <Sidebar active={active} setActive={setActive} version={String(version)} />
      <main className="workspace">
        <Topbar label={tabs.find(tab => tab.id === active)!.label} onRefresh={data.refresh} loading={data.loading} canExport={data.auth === 'ready'} />
        {data.error && <div className="error-banner">{data.error}</div>}
        {data.auth === 'ready' && <>
        {active === 'chat' && <ChatPage onSettled={data.chatSettled} persona={data.persona} />}
        {active === 'inbox' && <InboxPage pending={data.pending} pushLog={data.pushLog} refresh={() => data.refreshAfterWrite(['pending', 'pushLog', 'queue'])} />}
        {active === 'personas' && <PersonasPage personas={data.personas} persona={data.persona} setPersona={data.setPersona} refresh={() => data.refreshAfterWrite(['personas'])} />}
        {active === 'files' && <FilesPage roots={data.config?.effectiveReadRoots || []} />}
        {active === 'skills' && <SkillsPage data={data} setConfig={data.setConfig} refresh={refreshConfig} />}
        {active === 'tools' && <ToolsPage data={data} setConfig={data.setConfig} refresh={refreshConfig} />}
        {active === 'plans' && <PlansPage plans={data.plans} refresh={() => data.refreshAfterWrite(['plans'])} />}
        {active === 'cron' && <CronPage crons={data.crons} history={data.cronHistory} refresh={() => data.refreshAfterWrite(['crons'])} />}
        {active === 'stats' && <StatsPage stats={data.stats} queue={data.queue} sessions={data.sessions} />}
        {active === 'runtime' && <RuntimePage data={data} refresh={refreshConfig} />}
        {active === 'model' && <ModelPage config={data.config} />}
        {active === 'env' && <EnvPage env={data.env} />}
        {active === 'security' && <SecurityPage shellGuard={data.shellGuard} config={data.config} />}
        </>}
      </main>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
