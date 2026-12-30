import type { Task } from './data'

const windowMs = 2 * 60 * 60 * 1000

// One catch-up per task, using the latest elapsed offset just like the native alarm.
export function latestReminder(task: Task, now: number) {
  if (task.deleted_at || task.status === 'done' || !task.due_date || task.reminder_minutes == null)
    return
  const due = Date.parse(task.due_date)
  if (!Number.isFinite(due)) return
  const offsets = [task.reminder_minutes, ...(task.schedule?.alerts ?? [])]
  if (task.snoozed_until != null && task.snoozed_until > now) return
  let stamp = task.snoozed_until ?? -Infinity
  for (const offset of offsets) {
    const at = due - offset * 60000
    if (at <= now && at > stamp) stamp = at
  }
  if (stamp <= now - windowMs || stamp <= (task.reminded_at ?? -Infinity)) return
  return {
    stamp,
    overdue: stamp > due,
    key: ['tf-notified', task.owner_id, task.id, due].join('-'),
  }
}

export function reminderQueue(storage: () => Pick<Storage, 'getItem' | 'setItem'>) {
  const recent = new Map<string, number>()
  return (tasks: Task[], now: number) => {
    const due = []
    for (const [key, stamp] of recent) if (stamp <= now - windowMs) recent.delete(key)
    for (const task of tasks) {
      const event = latestReminder(task, now)
      if (!event) continue
      const { key, stamp, overdue } = event
      if ((recent.get(key) ?? -Infinity) >= stamp) continue
      try {
        const previous = storage().getItem(key)
        if (previous !== null && Number(previous) >= stamp) continue
        storage().setItem(key, String(stamp))
      } catch {
        // Storage may be unavailable. The current page can still avoid repeats.
      }
      recent.set(key, stamp)
      due.push({ task, overdue })
    }
    return due
  }
}
