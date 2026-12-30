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
export function parse(text: string) {
  const tags: string[] = []
  let priority: Level = 'medium',
    due_date: string | null = null,
    planned_date: string | null = null
  const title = text
    .replace(/(?:^|\s)[#＃]([^\s#＃]+)/g, (_, tag) => {
      tags.push(tag)
      return ' '
    })
    .replace(/[!！](高|中|低)/, (_, v) => {
      priority = v === '高' ? 'high' : v === '低' ? 'low' : 'medium'
      return ' '
    })
    .replace(
      /(今天|明天|后天)(?:\s*(上午|下午|晚上)?\s*(\d{1,2})(?:点|[:：])([0-5]\d)?分?)?/,
      (match, date, part, h, m) => {
        let hour = Number(h)
        if (hour > 23) return match
        if ((part === '下午' || part === '晚上') && hour < 12) hour += 12
        planned_date = day(new Date(), ['今天', '明天', '后天'].indexOf(date))
        if (h) due_date = new Date(planned_date + 'T' + pad(hour) + ':' + (m || '00')).toISOString()
        return ' '
      },
    )
    .trim()
  return {
    title,
    priority: priority as Level,
    tags: [...new Set(tags)],
    due_date: due_date as string | null,
    planned_date: planned_date as string | null,
  }
}
