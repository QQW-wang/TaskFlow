import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  history,
  planAhead,
  changes,
  reversePlan,
  nextOpening,
  studySteps,
} from '../src/autoplan.ts'

const now = Date.parse('2028-12-31T07:00')
const opts = { days: 3, from: 480, until: 1320, budget: 60, carry: true, predict: true }
const row = (id, fields = {}) => ({
  id,
  title: '任务' + id,
  priority: 'low',
  status: 'todo',
  tags: ['课内'],
  subtasks: [],
  ...fields,
})
const slot = (start, minutes = 30, planned_date = '2028-12-31') => ({
  planned_date,
  schedule: { start, minutes, alerts: [10, 0] },
})

test('按完成任务合计专注再取中位数，过滤回收站、未来与无归属记录，优先使用手设时长', () => {
  const tasks = [1, 2, 3, 4, 5].map((id) =>
    row(id, { status: 'done', project_id: 1, deleted_at: id === 4 ? 'deleted' : null }),
  )
  const sessions = [
    [1, 10],
    [1, 12],
    [2, 30],
    [3, 20],
    [4, 200],
    [5, 100],
    [null, 50],
    [6, 50],
  ].map(([task_id, minutes]) => ({
    task_id,
    minutes,
    finished_at: task_id === 5 ? '2030-01-01' : '2028-01-01',
  }))
  const estimate = history(tasks, sessions, now)
  assert.deepEqual(estimate(row(6, { project_id: 1 })), { minutes: 25, count: 3, source: '同项目' })
  assert.equal(estimate(row(6)).source, '标签 · 课内')
  assert.equal(history(tasks, sessions.slice(0, 3), now)(row(6)), undefined)
  const data = [...tasks, row(6, { planned_date: '2028-12-31' }), row(7, slot(null, 12))]
  const { proposals } = planAhead(data, sessions, now, opts)
  assert.deepEqual(
    proposals.map((p) => p.minutes),
    [25, 12],
  )
  assert.equal(planAhead(data, sessions, now, { ...opts, predict: false }).proposals[0].minutes, 30)
})

test('跨午夜占用、优先级、跨年、每日预算、过期提示和可逆变更', () => {
  const tasks = [
    row(1, slot('23:50', 520, '2028-12-30')),
    row(2, { priority: 'high' }),
    row(3, { due_date: '2028-12-31T08:59' }),
    row(4, slot('09:00')),
    row(5, slot(null, 65)),
    row(6, { planned_date: '2029-01-02' }),
    row(7, slot('08:00', 30, '2028-12-30')),
  ]
  const r = planAhead(tasks, [], now, opts)
  assert.deepEqual(
    r.proposals.map((p) => [p.t.id, p.date, p.at]),
    [
      [3, '2028-12-31', 510],
      [2, '2028-12-31', 570],
      [7, '2029-01-01', 480],
      [6, '2029-01-02', 480],
    ],
  )
  assert.equal(r.proposals[0].late, true)
  assert.equal(r.proposals[2].moved, true)
  assert.deepEqual(
    r.loads.map((d) => d.minutes),
    [60, 30, 30],
  )
  assert.deepEqual(
    r.pending.map((c) => c.t.id),
    [5],
  )
  const batch = changes(r.proposals)
  assert.deepEqual(batch[2].after.schedule.alerts, [10, 0])
  assert.equal(reversePlan(batch)[0].after.schedule, null)
  assert.deepEqual(reversePlan(reversePlan(batch)), batch)
  assert.equal(
    planAhead(tasks, [], now, { ...opts, carry: false }).proposals.some((p) => p.t.id === 7),
    false,
  )
})

test('仅移动所选冲突任务，跳过超出工作时段的日期，保留晚于截止警告', () => {
  const a = row(1, { ...slot('21:00', 60), due_date: '2028-12-31T23:00' })
  const b = row(2, slot('21:30'))
  const c = row(3, slot('08:00', 45, '2029-01-01'))
  const offer = nextOpening([a, b, c], a, now)
  assert.deepEqual([offer.date, offer.at, offer.late], ['2029-01-01', 525, true])
  assert.equal(a.schedule.start, '21:00')
})

test('结束前没有整段时间时留待处理，每批最多 35 项，校验起止时段', () => {
  const rows = Array.from({ length: 50 }, (_, i) => row(i + 1, slot(null, 5)))
  const late = Date.parse('2028-12-31T21:55:01')
  assert.equal(planAhead(rows, [], late, { ...opts, days: 1 }).pending.length, 50)
  const result = planAhead(rows, [], now, { ...opts, days: 7, budget: 480 })
  assert.equal(new Set(result.proposals.map((p) => p.at)).size, 35)
  assert.equal(result.pending.length, 15)
  assert.throws(() => planAhead(rows, [], now, { ...opts, from: 1320 }), /时段/)
})

test('仅向适合的学习任务提供拆解模板', () => {
  assert.equal(studySteps('取快递').length, 0)
  assert.match(studySteps('写实验报告')[0], /格式/)
  assert.match(studySteps('期末复习')[0], /考点/)
})
