import { test } from 'node:test'
import assert from 'node:assert/strict'
import { focusNow } from '../src/focusNow.ts'

const now = Date.parse('2029-01-01T09:00:20')
const row = (id, fields = {}) => ({
  id,
  priority: 'medium',
  status: 'todo',
  tags: ['复习'],
  ...fields,
})
const session = (task_id, minutes) => ({ task_id, minutes, finished_at: '2028-12-30T10:00' })
const timed = (id, start, minutes) =>
  row(id, { planned_date: '2029-01-01', schedule: { start, minutes } })

test('仅使用下一场日程前的整分钟，不提前安排未来任务', () => {
  const next = timed(2, '09:10', 30)
  assert.equal(focusNow([next], [], now), undefined)
  const result = focusNow([next, row(1)], [], now)
  assert.equal(result.minutes, 9)
  assert.match(result.reason, /下项日程前/)
  assert.equal(focusNow([timed(2, '09:01', 25), row(1)], [], now), undefined)
})

test('跨午夜优先当前日程，排除回收站和已完成任务', () => {
  const overnight = { ...timed(2, '23:50', 30), planned_date: '2028-12-31' }
  const tasks = [row(1), overnight, row(3, { deleted_at: '昨天' }), row(4, { status: 'done' })]
  const result = focusNow(tasks, [], Date.parse('2029-01-01T00:05'))
  assert.equal(result.t.id, 2)
  assert.equal(result.minutes, 15)
  assert.equal(focusNow(tasks.slice(2), [], now), undefined)
})

test('同标签历史扣除已专注时间，手填时长优先，不修改任务', () => {
  const tasks = [row(1), ...[2, 3, 4].map((id) => row(id, { status: 'done' }))]
  const sessions = [session(1, 10), session(2, 25), session(3, 30), session(4, 60)]
  const before = structuredClone(tasks)
  assert.equal(focusNow(tasks, sessions, now).minutes, 20)
  assert.deepEqual(tasks, before)
  tasks[0].schedule = { minutes: 12, start: null }
  assert.equal(focusNow(tasks, sessions, now).minutes, 2)
  assert.equal(focusNow(tasks, [...sessions, session(1, 5)], now).minutes, 5)
})

test('今天截止优先并按截止时间缩短，默认 25 分钟，最长 45 分钟', () => {
  const high = row(1, { priority: 'high' })
  const result = focusNow([high, row(2, { due_date: '2029-01-01T09:09' })], [], now)
  assert.equal(result.t.id, 2)
  assert.equal(result.minutes, 8)
  assert.equal(focusNow([high], [], now).minutes, 25)
  assert.equal(focusNow([row(1, { schedule: { minutes: 90 } })], [], now).minutes, 45)
})
