import type { Conflict } from './sync'

export function needsReview({ phone, pc, kind, ordinary }: Conflict): string {
  if (!phone || !pc) return '永久删除'
  if (phone.deleted_at || pc.deleted_at) return '涉及回收站'
  if (kind !== 'task') return kind === 'project' ? '项目变更' : '专注记录'
  if (ordinary === true) return ''
  if (
    ['schedule', 'due_date', 'planned_date', 'reminder_minutes'].some(
      (k) => JSON.stringify(phone[k]) !== JSON.stringify(pc[k]),
    )
  )
    return '日程或提醒变更'
  return ordinary === undefined ? '未分类冲突' : '其他变更'
}

export function fillOrdinary(
  rows: Conflict[],
  selected: Record<string, string>,
  side: 'phone' | 'pc',
) {
  const result = { ...selected }
  for (const row of rows) {
    if (!result[row.ticket] && !needsReview(row)) result[row.ticket] = side
  }
  return result
}
