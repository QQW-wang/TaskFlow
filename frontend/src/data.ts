export const states = { todo: '待开始', in_progress: '进行中', done: '已完成' }
export const levels = { high: '高', medium: '中', low: '低' }
export type State = keyof typeof states
export type Level = keyof typeof levels
export type Project = { id: number; name: string; color: string }
export type Session = { minutes: number; finished_at: string; task_id: number | null }
export type User = { username: string; email: string; id: number }
export type Task = {
  id: number
  owner_id: number
  title: string
  status: State
  previous_status: State
  priority: Level
  subtasks: { title: string; done: boolean }[]
  tags: string[]
  description: string | null
  due_date: string | null
  planned_date: string | null
  project_id: number | null
  completed_at: string | null
  deleted_at: string | null
  created_at: string
  reminder_minutes: number | null
  // Native Android delivery state, never sent in backup or sync payloads.
  reminded_at?: number
  snoozed_until?: number
  schedule?: { start: string | null; minutes: number; alerts: number[] } | null
  repeat_rule: string | null
  sort_order: number
}
declare global {
  interface Window {
    TaskFlowMobile: {
      request(path: string, method: string, data: string): string
      overdueInterval(): number
      setOverdueInterval(minutes: number): void
      remindersEnabled(): boolean
      takeShortcut?(): string
      manageReminders(): void
      listenerStatus(): string
      listenerDiagnostic(enable: boolean): string
      syncStatus(): string
      backupFile(kind: string, content: string): void
      backupStatus(): string
      backupCommand(action: string, input: string): void
      retryListener(): void
      syncCommand(action: string, input: string): void
      repairListener(): string
      openAppSettings(): void
      openAccessSettings(): void
    }
    taskFlowBack?: () => boolean
    taskFlowFile?: (error: string, value: string) => void
  }
}
// Enabled only by the APK build. Normal browsers always use the authenticated backend.
export const mobile = import.meta.env?.MODE === 'mobile'

export const key = 'taskflow_token'
export function token() {
  return sessionStorage.getItem(key) || localStorage.getItem(key)
}
export function signout() {
  sessionStorage.removeItem(key)
  localStorage.removeItem(key)
  location.reload()
}
// Version of the last workspace loaded into the view. Editors keep their opening version.
let version = 0
export function setVersion(value: number) {
  version = value
}
export function getVersion() {
  return version
}
export async function api<T = void>(
  path: string,
  method = 'GET',
  data?: unknown,
  expected = version,
): Promise<T> {
  const write =
    method !== 'GET' &&
    (/^\/(tasks|projects|focus)(\/|$)/.test(path) || path === '/backups/restore')
  if (mobile) {
    if (write) data = Object.assign({}, data, { _revision: expected })
    const result = JSON.parse(
      await window.TaskFlowMobile.request(path, method, JSON.stringify(data ?? {})),
    )
    if (result.error) throw Error(result.error)
    return result.data as T
  }
  const auth = token()
  const response = await fetch((import.meta.env.VITE_API_BASE || '/api/v1') + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(auth ? { Authorization: 'Bearer ' + auth } : {}),
      ...(write ? { 'X-TaskFlow-Version': String(expected) } : {}),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
  if (response.status === 204) return undefined as T
  const result = await response.json().catch(() => null)
  if (response.status === 401 && auth) signout()
  if (!response.ok || result === null) {
    const message = result?.detail
    throw Error(
      typeof message === 'string'
        ? message
        : response.status === 422
          ? '请检查格式、长度与必填项'
          : '无法连接服务，请稍后重试',
    )
  }
  return result
}
export async function collect(trash = false) {
  const result: Task[] = []
  for (let page = 1; ; page++) {
    const batch = await api<{ items: Task[]; pages: number }>(
      '/tasks?page_size=100&page=' + page + '&trash=' + trash,
    )
    result.push(...batch.items)
    if (page >= batch.pages) return result
  }
}
export function day(input: Date | string | number = new Date(), offset = 0) {
  const d = new Date(input)
  d.setDate(d.getDate() + offset)
  return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-')
}
export const pad = (n: number) => String(n).padStart(2, '0')
export function local(iso: string) {
  const d = new Date(iso)
  return day(d) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes())
}
export function due(t: Task) {
  return t.due_date ? day(t.due_date) : ''
}
function clockHour(raw: string) {
  if (/^\d+$/.test(raw)) return Number(raw)
  const names = '零一二三四五六七八九十'
  if (raw === '两') return 2
  if (raw === '十一' || raw === '十二') return raw === '十一' ? 11 : 12
  return raw.length === 1 ? names.indexOf(raw) : -1
}

export function parse(text: string, now = Date.now()) {
  const unchanged = (review: boolean) => ({
    title: text.trim(),
    priority: 'medium' as Level,
    tags: [] as string[],
    planned_date: null,
    due_date: null,
    review,
  })
  const tags: string[] = []
  let priority: Level = 'medium',
    due_date: string | null = null,
    planned_date: string | null = null
  let title = text
    .replace(/(?:^|\s)[#＃]([^\s#＃]+)/g, (_, tag) => {
      tags.push(tag)
      return ' '
    })
    .replace(/[!！](高|中|低)/, (_, v) => {
      priority = v === '高' ? 'high' : v === '低' ? 'low' : 'medium'
      return ' '
    })
  const dates = title.match(/今天|明天|后天|[本下]周[一二三四五六日天]/g) ?? []
  const durations = [...title.matchAll(/预计\s*(\d+)\s*分钟/g)]
  const reminders = [...title.matchAll(/提前\s*(\d+)\s*分钟提醒/g)]
  if (dates.length > 1 || durations.length > 1 || reminders.length > 1) return unchanged(true)
  if (dates[0]) {
    const date = dates[0]
    const weekday = '一二三四五六日'.indexOf(date.slice(-1).replace('天', '日'))
    const offset = date.includes('周')
      ? weekday - ((new Date(now).getDay() + 6) % 7) + (date.startsWith('下') ? 7 : 0)
      : ['今天', '明天', '后天'].indexOf(date)
    planned_date = day(now, offset)
    const after = title.slice(title.indexOf(date) + date.length)
    const clock = after.match(
      /^\s*(上午|下午|晚上)?\s*([零一二两三四五六七八九十\d]+)(?:点(半|\d+分?)?|[:：](\d+))/,
    )
    let consumed = date
    if (clock) {
      const [, part, h, minute, colon] = clock
      let hour = clockHour(h)
      const m = minute === '半' ? 30 : Number(minute?.replace('分', '') ?? colon ?? 0)
      if (
        hour < 0 ||
        hour > 23 ||
        h.length > 2 ||
        (part && (hour < 1 || hour > 12)) ||
        (colon && colon.length !== 2) ||
        m > 59 ||
        (minute && minute.replace('分', '').length > 2) ||
        /^[半零一二两三四五六七八九十\d:：]/.test(after.slice(clock[0].length))
      )
        return unchanged(true)
      if (part && part !== '上午' && hour < 12) hour += 12
      if (part === '上午' && hour === 12) hour = 0
      const wall = planned_date + 'T' + pad(hour) + ':' + pad(m)
      const instant = new Date(wall)
      if (!Number.isFinite(instant.getTime()) || local(instant.toISOString()) !== wall)
        return unchanged(true)
      due_date = instant.toISOString()
      consumed += clock[0]
    } else if (/^\s*(上午|下午|晚上|中午|凌晨|\d+\s*[:：点])/.test(after)) return unchanged(true)
    title = title.replace(consumed, ' ')
    if (/\d+[:：]\d+|[一二两三四五六七八九十\d]点/.test(title)) return unchanged(true)
  }
  const minutes = Number(durations[0]?.[1])
  const lead = Number(reminders[0]?.[1])
  if (durations.length) {
    if (minutes < 1 || minutes > 1440) return unchanged(true)
    title = title.replace(durations[0][0], ' ')
  }
  if (reminders.length) {
    if (!due_date || lead > 10080) return unchanged(true)
    title = title.replace(reminders[0][0], ' ')
  }
  title = title.trim()
  if (!title) return unchanged(true)
  return {
    title,
    review: title !== text.trim(),
    ...(durations.length ? { schedule: { start: null, minutes, alerts: [] } } : {}),
    ...(reminders.length ? { reminder_minutes: lead } : {}),
    priority: priority as Level,
    tags: [...new Set(tags)],
    due_date: due_date as string | null,
    planned_date: planned_date as string | null,
  }
}
