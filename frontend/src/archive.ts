export type Entry = { kind: 'project' | 'task' | 'focus'; uid: string; value: Record<string, any> }
export type Archive = { format: 1; created: number; records: Entry[] }
const encoder = new TextEncoder()
const limit = 12 * 1024 * 1024
function ensure(ok: unknown): asserts ok {
  if (!ok) throw Error('备份格式、版本或记录关联无效，未进行恢复')
}
const text = (v: unknown, max: number) =>
  typeof v === 'string' && !!v.trim() && [...v].length <= max
const time = (v: unknown) =>
  typeof v === 'string' && /^\d{4}-\d\d-\d\dT.*Z$/.test(v) && Number.isFinite(Date.parse(v))
const status = (v: unknown) => typeof v === 'string' && ['todo', 'in_progress', 'done'].includes(v)
export function validate(a: Archive) {
  ensure(
    a?.format === 1 &&
      Number.isSafeInteger(a.created) &&
      a.created > 0 &&
      Array.isArray(a.records) &&
      a.records.length <= 20000,
  )
  const keys = new Set<string>(),
    names = new Set<string>()
  for (const { kind, uid, value: v } of a.records) {
    ensure(
      ['task', 'project', 'focus'].includes(kind) &&
        typeof uid === 'string' &&
        /^[a-f0-9]{32}$/.test(uid) &&
        !keys.has(kind + uid),
    )
    keys.add(kind + uid)
    ensure(v && typeof v === 'object' && !Array.isArray(v))
    const allowed =
      kind === 'project'
        ? 'name color'
        : kind === 'focus'
          ? 'minutes finished_at task'
          : 'title priority status due_date planned_date description tags subtasks project sort_order reminder_minutes repeat_rule previous_status completed_at deleted_at created_at next_created schedule'
    ensure(Object.keys(v).every((k) => allowed.split(' ').includes(k)))
    if (kind === 'project') {
      ensure(text(v.name, 50) && !names.has(v.name) && /^#[a-fA-F0-9]{6}$/.test(v.color))
      names.add(v.name)
    } else if (kind === 'focus') {
      ensure(
        Number.isInteger(v.minutes) && v.minutes >= 1 && v.minutes <= 1440 && time(v.finished_at),
      )
    } else {
      ensure(
        text(v.title, 200) &&
          status(v.status) &&
          status(v.previous_status) &&
          ['low', 'medium', 'high'].includes(v.priority),
      )
      ensure(
        v.description === null ||
          (typeof v.description === 'string' && v.description.length <= 5000),
      )
      ensure(
        time(v.created_at) &&
          [v.due_date, v.completed_at, v.deleted_at].every((d) => d === null || time(d)),
      )
      ensure(
        v.planned_date === null ||
          (/^\d{4}-\d\d-\d\d$/.test(v.planned_date) &&
            Number.isFinite(Date.parse(v.planned_date)) &&
            new Date(v.planned_date).toISOString().slice(0, 10) === v.planned_date),
      )
      ensure(
        v.repeat_rule === null ||
          (['daily', 'weekly', 'monthly'].includes(v.repeat_rule) &&
            (v.planned_date || v.due_date)),
      )
      ensure(
        v.reminder_minutes === null ||
          (v.due_date &&
            Number.isInteger(v.reminder_minutes) &&
            v.reminder_minutes >= 0 &&
            v.reminder_minutes <= 10080),
      )
      const s = v.schedule
      if (s != null)
        ensure(
          Object.keys(s).every((k) => ['minutes', 'start', 'alerts'].includes(k)) &&
            Number.isInteger(s.minutes) &&
            s.minutes >= 1 &&
            s.minutes <= 1440 &&
            (s.start === null ||
              (v.planned_date &&
                typeof s.start === 'string' &&
                /^([01]\d|2[0-3]):[0-5]\d$/.test(s.start))) &&
            Array.isArray(s.alerts) &&
            (!s.alerts.length || v.reminder_minutes !== null) &&
            s.alerts.length === new Set(s.alerts).size &&
            s.alerts.every((n: unknown) => [-15, 0, 10, 30, 60, 1440].includes(n as number)),
        )
      ensure(
        Number.isFinite(v.sort_order) &&
          (v.next_created === undefined || typeof v.next_created === 'boolean'),
      )
      ensure(
        Array.isArray(v.tags) && v.tags.length <= 20 && v.tags.every((t: unknown) => text(t, 30)),
      )
      ensure(
        Array.isArray(v.subtasks) &&
          v.subtasks.length <= 100 &&
          v.subtasks.every((s: any) => text(s?.title, 200) && typeof s.done === 'boolean'),
      )
    }
  }
  for (const { kind, value: v } of a.records) {
    const ref = kind === 'task' ? 'project' : kind === 'focus' ? 'task' : ''
    if (ref) ensure(v[ref] === null || (typeof v[ref] === 'string' && keys.has(ref + v[ref])))
  }
  return a
}

// Record keys are stable across installations. JSON object key order is irrelevant.
function canonical(value: unknown): string {
  return JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((key) => [key, v[key]]),
        )
      : v,
  )
}
export function compareArchive(current: Archive, incoming: Archive) {
  const local = new Map(current.records.map((r) => [r.kind + r.uid, r.value]))
  let added = 0,
    changed = 0,
    same = 0
  for (const row of incoming.records) {
    const key = row.kind + row.uid
    const old = local.get(key)
    if (!old) added++
    else if (canonical(old) !== canonical(row.value)) changed++
    else same++
    local.delete(key)
  }
  return { added, changed, same, outside: local.size }
}

export function subset(a: Archive, scope: string) {
  if (scope === 'all') return a
  const selected = a.records.filter((r) => r.kind === scope)
  const ids = new Set(selected.map((r) => r.value.task))
  if (scope === 'focus')
    selected.push(...a.records.filter((r) => r.kind === 'task' && ids.has(r.uid)))
  const projects = new Set(selected.map((r) => r.value.project))
  if (scope !== 'project')
    selected.push(...a.records.filter((r) => r.kind === 'project' && projects.has(r.uid)))
  return { ...a, records: selected }
}

function b64(bytes: Uint8Array) {
  const parts: string[] = []
  for (let i = 0; i < bytes.length; i += 8192)
    parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)))
  return btoa(parts.join(''))
}
function bytes(encoded: string) {
  const raw = atob(encoded),
    data = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i)
  return data
}
async function key(password: string, salt: Uint8Array<ArrayBuffer>) {
  if (!crypto.subtle) throw Error('当前环境不支持加密，请更新 WebView 或使用本机安全页面')
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, [
    'deriveKey',
  ])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, hash: 'SHA-256', iterations: 600000 },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}
export async function seal(a: Archive, password: string) {
  if (password.length < 10) throw Error('请设置至少 10 位备份密码')
  const plain = encoder.encode(JSON.stringify(validate(a)))
  if (plain.length > limit) throw Error('备份超过 12 MiB，无法导出')
  const salt = crypto.getRandomValues(new Uint8Array(16)),
    iv = crypto.getRandomValues(new Uint8Array(12))
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    await key(password, salt),
    plain,
  )
  return ['TFB1', b64(salt), b64(iv), b64(new Uint8Array(encrypted))].join('.')
}
export async function unseal(file: string, password: string) {
  let raw: ArrayBuffer
  try {
    const parts = file.trim().split('.')
    ensure(file.length <= 18 * 1024 * 1024 && parts.length === 4 && parts[0] === 'TFB1')
    const salt = bytes(parts[1]),
      iv = bytes(parts[2]),
      payload = bytes(parts[3])
    ensure(salt.length === 16 && iv.length === 12 && payload.length <= limit + 16)
    raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await key(password, salt), payload)
  } catch {
    throw Error('密码错误或备份损坏，未进行恢复')
  }
  return validate(JSON.parse(new TextDecoder().decode(raw)))
}

export function csv(a: Archive) {
  const projects = new Map(
    a.records.filter((r) => r.kind === 'project').map((r) => [r.uid, r.value.name]),
  )
  const rows = [
    [
      '任务',
      '项目',
      '状态',
      '优先级',
      '计划日',
      '截止时间 UTC',
      '标签',
      '备注',
      '回收站',
      '开始时间',
      '预计分钟',
      '提前提醒分钟（负值为逾期）',
    ],
  ]
  for (const { kind, value: v } of a.records)
    if (kind === 'task')
      rows.push([
        v.title,
        projects.get(v.project),
        v.status,
        v.priority,
        v.planned_date,
        v.due_date,
        v.tags.join('、'),
        v.description,
        v.deleted_at ? '是' : '否',
        v.schedule?.start,
        v.schedule?.minutes,
        v.reminder_minutes == null
          ? ''
          : [v.reminder_minutes, ...(v.schedule?.alerts ?? [])].join('、'),
      ])
  const cell = (s = '') =>
    '"' + (/^\s*[=+\-@\t\r\n]/.test(s) ? "'" : '') + String(s ?? '').replaceAll('"', '""') + '"'
  return '\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n')
}
