import { day, pad, type Task, type Session } from './data.ts'

export function clock(m: number) {
  return (m >= 1440 ? '次日 ' : '') + pad(Math.floor(m / 60) % 24) + ':' + pad(m % 60)
}
export function schedule(t: Task, start: string | null) {
  return { minutes: t.schedule?.minutes ?? 30, alerts: t.schedule?.alerts ?? [], start }
}
function block(t: Task, date: string) {
  const start = t.schedule?.start
  if (!start || !t.planned_date) return
  const [h, m] = start.split(':').map(Number)
  const at = h * 60 + m + (t.planned_date === date ? 0 : t.planned_date < date ? -1440 : 1440)
  return { t, at, end: at + t.schedule!.minutes, conflict: false }
}
export function timeline(tasks: Task[], date: string) {
  const noon = date + 'T12:00'
  const dates = [day(noon, -1), date, day(noon, 1)]
  const blocks = tasks
    .filter((t) => !t.deleted_at && t.status !== 'done' && dates.includes(t.planned_date ?? ''))
    .map((t) => block(t, date))
    .filter((b): b is NonNullable<typeof b> => !!b)
    .sort((a, b) => a.at - b.at)
  let longest: (typeof blocks)[number] | undefined
  for (const b of blocks) {
    if (longest && longest.end > b.at) longest.conflict = b.conflict = true
    if (!longest || longest.end < b.end) longest = b
  }
  return blocks.filter((b) => b.end > 0 && b.at < 1440)
}
export function recommend(tasks: Task[], now: number, budget: number) {
  const today = day(now),
    time = new Date(now)
  const booked = timeline(tasks, today)
  const timed = new Set(booked.map((b) => b.t.id))
  const from = Math.max(
    480,
    Math.ceil((time.getHours() * 60 + time.getMinutes() + (time.getSeconds() ? 1 : 0)) / 5) * 5,
  )
  const choices = tasks
    .filter(
      (t) =>
        !t.deleted_at &&
        !timed.has(t.id) &&
        t.status !== 'done' &&
        (!t.planned_date ||
          t.planned_date < today ||
          (t.planned_date === today && !t.schedule?.start)),
    )
    .map((t) => {
      const due = t.due_date ? Date.parse(t.due_date) : Infinity
      const minutes = t.schedule?.minutes ?? 30
      const reasons: string[] = []
      let score = 0
      function add(n: number, reason: string) {
        score += n
        reasons.push(reason)
      }
      if (due <= now) add(120, '已逾期')
      else if (due < now + 86400000) add(75, '24 小时内截止')
      else if (due < now + 3 * 86400000) add(20, '临近截止')
      if (t.planned_date) add(40, t.planned_date < today ? '之前未完成' : '今日计划')
      if (t.priority === 'high') add(30, '高优先级')
      else if (t.priority === 'medium') score += 10
      if (t.status === 'in_progress' || t.subtasks.some((s) => s.done)) add(15, '继续推进')
      if (minutes <= 15) add(5, '短任务')
      return { t, score, due, minutes, reason: reasons.slice(0, 3).join(' · ') || '待安排' }
    })
    .sort((a, b) => b.score - a.score || a.due - b.due || a.t.id - b.t.id)
  const suggestions = []
  for (const c of choices) {
    if (c.minutes > budget) continue
    let at = from
    for (const b of booked) {
      if (at + c.minutes <= b.at) break
      at = Math.max(at, b.end)
    }
    const end = at + c.minutes
    if (end > 1320) continue
    const late = c.due > now && Date.parse(today + 'T' + clock(end)) > c.due
    suggestions.push({ ...c, at, end, late })
    booked.push({ at, end, t: c.t, conflict: false })
    booked.sort((a, b) => a.at - b.at)
    budget -= c.minutes
    if (suggestions.length === 5) break
  }
  return { suggestions, remaining: choices.length - suggestions.length, first: choices[0] }
}

export function report(tasks: Task[], sessions: Session[], now: number, days: number) {
  const start = day(now, 1 - days)
  const within = (s: string | null) => !!s && day(s) >= start && Date.parse(s) <= now
  const active = tasks.filter((t) => !t.deleted_at)
  const done = active.filter((t) => t.status === 'done' && within(t.completed_at))
  const dated = done.filter((t) => t.due_date)
  const onTime = dated.filter((t) => Date.parse(t.completed_at!) <= Date.parse(t.due_date!)).length
  const overdue = active
    .filter((t) => t.status !== 'done' && t.due_date && Date.parse(t.due_date) < now)
    .sort((a, b) => Date.parse(a.due_date!) - Date.parse(b.due_date!))
  const focus = sessions.filter((s) => within(s.finished_at)).reduce((a, s) => a + s.minutes, 0)
  return {
    done: done.length,
    created: active.filter((t) => within(t.created_at)).length,
    onTime,
    dated: dated.length,
    overdue,
    focus,
  }
}
