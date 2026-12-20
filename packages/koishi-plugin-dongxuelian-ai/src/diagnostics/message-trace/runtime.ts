// MODULE: 低频系统状态变化只记录固定编号和有限对象，不接收日志、正文或错误原文。
import { randomBytes, createHash } from 'node:crypto'
import { appendFileSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { recordProcessOwner, readInterruptedProcesses } from './process-state'
const { DATA_DIR } = require('../../core/constants') as typeof import('../../core/constants')

export const RUNTIME_CODES = Object.freeze({
  'service.ready':'service', 'service.disposed':'service', 'service.start_failed':'service', 'service.stop_failed':'service',
  'service.interrupted':'service',
  'protocol.online':'protocol', 'protocol.offline':'protocol', 'protocol.connecting':'protocol', 'protocol.stopped':'protocol',
  'protocol.switched':'protocol', 'protocol.switch_failed':'protocol',
  'resource.critical':'resource', 'resource.available':'resource',
  'media.failed':'media', 'media.available':'media',
  'config.saved':'config', 'config.failed':'config', 'config.invalid':'config', 'config.valid':'config',
  'maintenance.enabled':'config', 'maintenance.disabled':'config',
  'push.report':'message', 'push.report_notice':'message', 'push.report_unknown':'message',
  'push.reminder':'message', 'push.reminder_failed':'message',
} as const)
type RuntimeCode = keyof typeof RUNTIME_CODES
const subjects = ['bot','onebot','napcat','sl','settings','trace','participation','memory','image','voice','file','report','reminder','throttle','maintenance'] as const
type Subject = typeof subjects[number]
export interface RuntimeEvent { id:string; code:RuntimeCode; at:number; subject:Subject; account?:string; taskKey?:string }
const root = join(DATA_DIR,'message-trace')
const DAY = 86400000
const LIMIT = 512 * 1024
let cleanedDay = -1
let writeFailed = false
const mediaFailures = new Set<Subject>()

function publishedName(day: number): string { return `runtime-${day}.jsonl` }

function prune(day: number): void {
  if (cleanedDay === day) return
  for (const name of readdirSync(root)) {
    const match = /^runtime-(\d{1,8})\.jsonl$/.exec(name)
    if (match && Number(match[1]) < day-3) unlinkSync(join(root,name))
  }
  cleanedDay = day
}

export function eventKey(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0,24)
}

// 不同进程只追加单行，清理仅移除完全过期的分片。记录失败不得影响操作结果。
export function recordRuntime(code: RuntimeCode, subject: Subject, account?: string, taskId?: string): void {
  try {
    if (!Object.prototype.hasOwnProperty.call(RUNTIME_CODES,code) || !subjects.includes(subject)) return
    const at = Date.now()
    const day = Math.floor(at / DAY)
    mkdirSync(root,{recursive:true,mode:0o700})
    prune(day)
    const file = join(root,publishedName(day))
    if ((statSync(file,{throwIfNoEntry:false})?.size ?? 0) >= LIMIT) return
    const row: RuntimeEvent = {id:randomBytes(16).toString('hex'),code,at,subject}
    if (code==='service.ready' || code==='service.disposed') recordProcessOwner(row.id,at,code==='service.disposed')
    if (account) row.account = eventKey(account)
    if (taskId) row.taskKey = eventKey(taskId)
    appendFileSync(file,JSON.stringify(row)+'\n',{mode:0o600})
  } catch { writeFailed = true }
}

export function observeMedia(event:string, kind:unknown, taskId:unknown): void {
  const subject = kind === 'media_voice_transcription' ? 'voice' : kind === 'media_file_analysis' ? 'file' : 'image'
  const id = typeof taskId === 'string' ? taskId : undefined
  if (event === 'media_task_failed') {
    mediaFailures.add(subject)
    recordRuntime('media.failed',subject,undefined,id)
  } else if (event === 'media_task_done' && mediaFailures.delete(subject)) {
    recordRuntime('media.available',subject,undefined,id)
  }
}

export async function readRuntimeEvents(now = Date.now()) {
  const rows: RuntimeEvent[] = []
  let incomplete = writeFailed
  try {
    for (const {id,at} of readInterruptedProcesses(now)) rows.push({id,at,code:'service.interrupted',subject:'bot'})
  } catch { incomplete=true }
  const day = Math.floor(now / DAY)
  for (let d = day-3; d<=day; d++) {
    const file=join(root,publishedName(d))
    try {
      const size=(await stat(file)).size
      if (size>=LIMIT) incomplete=true
      if (size>LIMIT+4096) continue
      const lines=(await readFile(file,'utf8')).split('\n')
      if (lines.pop()) incomplete=true
      for (const line of lines) {
        try {
          const {id,code,at,subject,account,taskKey}:RuntimeEvent=JSON.parse(line)
          if (!Number.isSafeInteger(at) || Math.floor(at/DAY)!==d || !/^[a-f0-9]{32}$/.test(id) || !subjects.includes(subject) ||
            !Object.prototype.hasOwnProperty.call(RUNTIME_CODES,code) || [account,taskKey].some(key=>key!==undefined&&!/^[a-f0-9]{24}$/.test(key))) {
            incomplete=true
            continue
          }
          if (at>now-3*DAY && at<=now) rows.push({id,code,at,subject,account,taskKey})
        } catch { incomplete=true }
      }
    } catch (error) { if ((error as NodeJS.ErrnoException).code!=='ENOENT') incomplete=true }
  }
  return {rows,incomplete}
}
