import { test } from 'node:test'
import assert from 'node:assert/strict'
import { recommend, timeline, report } from '../src/planner.ts'

const today = '2027-01-03',
  now = Date.parse(today + 'T09:00')
function task(id, start = null, minutes = 30, extra = {}) {
  return {
    id,
    status: 'todo',
    planned_date: today,
    priority: 'medium',
    subtasks: [],
    schedule: { start, minutes, alerts: [] },
    ...extra,
  }
}
test('跨日、嵌套、相接时段及已完成任务', () => {
  const tasks = [
    task(1, '23:40', 60, { planned_date: '2027-01-02' }),
    task(2, '00:10', 10),
    task(3, '00:30', 10),
    task(4, '00:40'),
    task(5, '00:45', 20, { status: 'done' }),
  ]
  assert.deepEqual(
    timeline(tasks, today).map((b) => b.conflict),
    [true, true, true, false],
  )
  assert.equal(recommend(tasks, now, 120).remaining, 0)
})
test('优先处理逾期，避开固定时段，遵守预算和截止提示', () => {
  const tasks = [
    task(1, '09:15', 45),
    task(2, null, 15),
    task(3, null, 30, { due_date: today + 'T08:00' }),
    task(4, null, 30, { due_date: today + 'T10:45' }),
    task(5, null, 15, { planned_date: '2027-01-04' }),
  ]
  const r = recommend(tasks, now, 75)
  assert.deepEqual(
    r.suggestions.map((c) => [c.t.id, c.at, c.late]),
    [
      [3, 600, false],
      [4, 630, true],
      [2, 540, false],
    ],
  )
  assert.equal(recommend(tasks, now, 30).suggestions.length, 1)
  assert.equal(recommend(tasks, Date.parse(today + 'T22:00'), 60).suggestions.length, 0)
})
test('按本地日统计，排除回收站并区分无截止任务', () => {
  const tasks = [
    task(1, null, 30, {
      status: 'done',
      completed_at: today + 'T08:00',
      due_date: today + 'T08:01',
    }),
    task(2, null, 30, { status: 'done', completed_at: '2026-12-31T23:55' }),
    task(3, null, 30, { deleted_at: 'x', due_date: today + 'T08:00' }),
  ]
  const sessions = [{ minutes: 25, finished_at: '2026-12-31T23:55' }]
  assert.equal(report(tasks, sessions, now, 1).done, 1)
  assert.deepEqual(report(tasks, sessions, now, 7), {
    done: 2,
    created: 0,
    dated: 1,
    onTime: 1,
    overdue: [],
    focus: 25,
  })
})
