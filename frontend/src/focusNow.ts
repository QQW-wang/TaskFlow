import { day, type Task, type Session } from './data.ts'
import { history } from './autoplan.ts'

// Recommend a single block, never reschedule a task or start a timer.
export function focusNow(tasks: Task[], sessions: Session[], now: number) {
  const today = day(now)
  const active = tasks.filter((t) => !t.deleted_at && t.status !== 'done')
  const running = new Map<number, number>()
  let next = Infinity
  for (const t of active) {
    if (!t.planned_date || !t.schedule?.start) continue
    const start = Date.parse(t.planned_date + 'T' + t.schedule.start)
    const end = start + t.schedule.minutes * 60000
    if (start > now) next = Math.min(next, start)
    else if (end > now) running.set(t.id, end)
  }
  const spent = new Map<number, number>()
  for (const s of sessions) {
    if (s.task_id != null && s.minutes > 0 && Date.parse(s.finished_at) <= now)
      spent.set(s.task_id, (spent.get(s.task_id) ?? 0) + s.minutes)
  }
  const estimate = history(tasks, sessions, now)
  const options = active.flatMap((t) => {
    if (
      running.size
        ? !running.has(t.id)
        : (t.planned_date && t.planned_date > today) ||
          (t.schedule?.start &&
            t.planned_date &&
            Date.parse(t.planned_date + 'T' + t.schedule.start) > now)
    )
      return []
    const due = t.due_date ? Date.parse(t.due_date) : Infinity
    const urgent = due <= now || (t.due_date && day(t.due_date) === today)
    const priority = { high: 2, medium: 1, low: 0 }[t.priority]
    const sample = t.schedule ? undefined : estimate(t)
    const total = t.schedule?.minutes ?? sample?.minutes
    const used = spent.get(t.id) ?? 0
    const target = total ? (total > used ? total - used : 5) : 25
    const until = Math.min(next, running.get(t.id) ?? Infinity, due > now ? due : Infinity)
    const room = Math.floor((until - now) / 60000)
    if (room < 1) return []
    const minutes = Math.min(45, room, target)
    const reasons = [
      running.has(t.id)
        ? '当前日程'
        : due <= now
          ? '已逾期'
          : urgent
            ? '今天截止'
            : t.priority === 'high'
              ? '高优先级'
              : t.status === 'in_progress'
                ? '继续进行中的任务'
                : t.planned_date === today
                  ? '今天计划'
                  : '可利用当前空档',
    ]
    if (total)
      reasons.push(
        (sample ? sample.source + ' ' + sample.count + ' 项中位数' : '预计') +
          ' ' +
          total +
          ' 分钟',
      )
    if (used) reasons.push('已专注 ' + used + ' 分钟')
    if (total && total <= used) reasons.push('建议短时收尾')
    if (minutes === room)
      reasons.push(until === next ? '下项日程前' : until === due ? '截止前' : '当前时段内')
    const score =
      (urgent ? 20 : 0) +
      priority * 4 +
      (t.status === 'in_progress' ? 2 : 0) +
      (t.planned_date === today ? 1 : 0)
    return [{ t, minutes, reason: reasons.join(' · '), score, due }]
  })
  return options.sort((a, b) => b.score - a.score || a.due - b.due || a.t.id - b.t.id)[0]
}
