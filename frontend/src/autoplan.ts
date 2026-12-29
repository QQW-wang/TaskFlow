import { day, type Task, type Session } from './data.ts'
import { clock, timeline } from './planner.ts'

type Sample = { minutes: number; count: number; source: string }
export function history(tasks: Task[], sessions: Session[], now: number) {
  const totals = new Map<number, number>()
  for (const s of sessions) {
    if (s.task_id == null || !(s.minutes > 0) || !(Date.parse(s.finished_at) <= now)) continue
    totals.set(s.task_id, (totals.get(s.task_id) ?? 0) + s.minutes)
  }
  const groups = new Map<string, number[]>()
  function keys(t: Pick<Task, 'project_id' | 'tags'>) {
    const tags = [...new Set(t.tags ?? [])].filter((x) => x !== 'QQ').map((x) => '标签 · ' + x)
    return t.project_id ? ['项目 · ' + t.project_id, ...tags] : tags
  }
  for (const t of tasks) {
    const minutes = totals.get(t.id)
    if (!minutes || t.deleted_at || t.status !== 'done') continue
    for (const key of keys(t)) {
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key)!.push(minutes)
    }
  }
  const samples = new Map<string, Sample>()
  for (const [key, values] of groups) {
    if (values.length < 3) continue
    values.sort((a, b) => a - b)
    const mid = Math.floor(values.length / 2)
    const median = values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2
    samples.set(key, {
      minutes: Math.min(1440, Math.ceil(median / 5) * 5),
      count: values.length,
      source: key.startsWith('项目') ? '同项目' : key,
    })
  }
  return (t: Pick<Task, 'project_id' | 'tags'>) => {
    for (const key of keys(t)) if (samples.has(key)) return samples.get(key)!
  }
}

export type Settings = {
  days: number
  budget: number
  from: number
  until: number
  carry: boolean
  predict: boolean
}
export type Slot = Pick<Task, 'planned_date'> & { schedule: NonNullable<Task['schedule']> | null }
export type Change = { id: number; before: Slot; after: Slot; due_date: string | null }
export type Proposal = {
  t: Task
  date: string
  at: number
  end: number
  minutes: number
  reason: string
  estimate: string
  late: boolean
  moved: boolean
}
export function changes(items: Proposal[]): Change[] {
  return items.map(({ t, date, at, minutes }) => ({
    id: t.id,
    due_date: t.due_date ?? null,
    before: { planned_date: t.planned_date ?? null, schedule: t.schedule ?? null },
    after: {
      planned_date: date,
      schedule: { start: clock(at), minutes, alerts: t.schedule?.alerts ?? [] },
    },
  }))
}
export function reversePlan(batch: Change[]) {
  return batch.map((c) => ({ ...c, before: c.after, after: c.before }))
}

export function studySteps(title: string) {
  if (/实验报告|课程报告|论文/.test(title))
    return ['核对格式和提交要求', '整理材料与数据', '完成初稿', '检查引用和排版', '导出并提交']
  if (/复习|考试|备考/.test(title))
    return ['列出考点和薄弱章节', '回忆关键概念与公式', '限时练习', '订正错题并记录原因']
  if (/作业|习题|刷题/.test(title))
    return ['确认题目范围', '独立完成题目', '检查并订正', '整理答案']
  if (/学习|阅读|预习|网课/.test(title))
    return ['确定本次学习目标', '阅读或观看课程', '用自己的话整理要点', '做一道练习自测']
  return []
}

// Reuse the same slot search, treating only the selected task as movable.
export function nextOpening(tasks: Task[], target: Task, now: number) {
  if (!target.schedule?.start || !target.planned_date) return
  const earliest = Math.max(now, Date.parse(target.planned_date + 'T' + target.schedule.start))
  const fixed = tasks.filter((t) => t.id !== target.id && t.schedule?.start && t.planned_date)
  const candidate = {
    ...target,
    planned_date: day(earliest),
    schedule: { ...target.schedule, start: null },
  }
  const { proposals } = planAhead([...fixed, candidate], [], earliest, {
    days: 7,
    from: 480,
    until: 1320,
    budget: 1440,
    carry: false,
    predict: false,
  })
  return proposals[0]
}

// Work in local calendar days. A task is never split or moved ahead of its planned day.
export function planAhead(tasks: Task[], sessions: Session[], now: number, options: Settings) {
  const { days, budget, from, until, carry, predict } = options
  if (
    ![1, 3, 7].includes(days) ||
    ![from, until, budget].every(Number.isInteger) ||
    from < 0 ||
    from >= until ||
    until > 1439 ||
    budget < 1 ||
    budget > 1440
  )
    throw Error('请检查每日时段和可用分钟数')
  const today = day(now),
    last = day(now, days - 1)
  const estimate = history(tasks, sessions, now)
  const nowDate = new Date(now)
  const current =
    nowDate.getHours() * 60 +
    nowDate.getMinutes() +
    (nowDate.getSeconds() || nowDate.getMilliseconds() ? 1 : 0)
  const choices = []
  for (const t of tasks) {
    if (t.deleted_at || t.status === 'done' || (t.planned_date && t.planned_date > last)) continue
    const start = t.schedule?.start
    if (start && t.planned_date) {
      const finish = Date.parse(t.planned_date + 'T' + start) + t.schedule!.minutes * 60000
      if (!carry || finish > now) continue
    }
    if (!carry && t.planned_date && t.planned_date < today) continue
    const sample = predict && !t.schedule ? estimate(t) : undefined
    const minutes = t.schedule?.minutes ?? sample?.minutes ?? 30
    const due = t.due_date ? Date.parse(t.due_date) : Infinity
    const reasons: string[] = []
    let score = 0
    const add = (weight: number, why: string) => {
      score += weight
      reasons.push(why)
    }
    if (due <= now) add(180, '已逾期')
    else if (due - now <= minutes * 60000 + 3600000) add(135, '截止前余量不足 1 小时')
    else if (due - now <= 86400000) add(95, '24 小时内截止')
    else if (due - now <= 259200000) add(40, '3 天内截止')
    if (t.planned_date && (t.planned_date < today || start)) add(35, '之前未完成')
    else if (t.planned_date === today) add(25, '今日计划')
    if (t.priority === 'high') add(35, '高优先级')
    else if (t.priority === 'medium') score += 10
    if (t.status === 'in_progress' || t.subtasks.some((s) => s.done)) add(15, '继续推进')
    choices.push({
      t,
      score,
      due,
      minutes,
      reason: reasons.join(' · ') || '待安排',
      estimate: sample
        ? sample.source + ' · ' + sample.count + ' 项历史中位数'
        : t.schedule
          ? '已设时长'
          : '默认时长',
    })
  }
  choices.sort((a, b) => b.score - a.score || a.due - b.due || a.t.id - b.t.id)
  const proposals: Proposal[] = []
  const used = new Set<number>()
  const loads = []
  for (let i = 0; i < days; i++) {
    const date = day(now, i)
    const gaps: { at: number; end: number }[] = []
    let cursor = Math.max(from, i === 0 ? current : 0)
    for (const b of timeline(tasks, date)) {
      if (b.at > cursor && cursor < until) gaps.push({ at: cursor, end: Math.min(until, b.at) })
      cursor = Math.max(cursor, b.end)
    }
    if (cursor < until) gaps.push({ at: cursor, end: until })
    let left = budget
    for (const c of choices) {
      if (!left || proposals.length >= 35) break
      if (used.has(c.t.id) || (c.t.planned_date && c.t.planned_date > date) || c.minutes > left)
        continue
      for (const gap of gaps) {
        const at = Math.ceil(gap.at / 5) * 5,
          end = at + c.minutes
        if (end > gap.end) continue
        const startMs = Date.parse(date + 'T' + clock(at)),
          endMs = Date.parse(date + 'T' + clock(end))
        if (endMs - startMs !== c.minutes * 60000 || startMs < now) continue
        proposals.push({
          t: c.t,
          date,
          at,
          end,
          minutes: c.minutes,
          reason: c.reason,
          estimate: c.estimate,
          late: endMs > c.due,
          moved: !!c.t.schedule?.start || !!(c.t.planned_date && c.t.planned_date !== date),
        })
        used.add(c.t.id)
        left -= c.minutes
        gap.at = end
        break
      }
    }
    loads.push({ date, minutes: budget - left })
  }
  const pending = choices.filter((c) => !used.has(c.t.id))
  return { proposals, loads, pending }
}
