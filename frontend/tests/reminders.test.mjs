import { test } from 'node:test'
import assert from 'node:assert/strict'
import { latestReminder, reminderQueue } from '../src/reminders.ts'

const time = Date.parse('2030-01-01T00:00Z')
const minute = 60000
const task = {
  owner_id: 1,
  id: 10,
  status: 'todo',
  title: '临时测试',
  due_date: new Date(time).toISOString(),
  reminder_minutes: 30,
  schedule: { alerts: [10, 0, -15] },
}
function storage() {
  const memory = new Map()
  return () => ({ getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v) })
}

test('休眠跨过多个提醒只补最近一条，两小时边界不再补发', () => {
  assert.equal(latestReminder(task, time - 31 * minute), undefined)
  assert.equal(latestReminder(task, time - 30 * minute).stamp, time - 30 * minute)
  assert.equal(latestReminder(task, time + 7 * minute).stamp, time)
  assert.equal(latestReminder(task, time + 18 * minute).overdue, true)
  assert.equal(latestReminder(task, time + 135 * minute - 1).stamp, time + 15 * minute)
  assert.equal(latestReminder(task, time + 135 * minute), undefined)
})

test('页面刷新和时钟回拨不重复，下一时段、改期和其他账号互不干扰', () => {
  const read = storage()
  const scan = reminderQueue(read)
  assert.equal(scan([task], time).length, 1)
  assert.equal(scan([task], time - minute).length, 0)
  assert.equal(reminderQueue(read)([task], time + minute).length, 0)
  assert.equal(scan([task], time + 16 * minute).length, 1)
  assert.equal(scan([{ ...task, owner_id: 2 }], time).length, 1)
  assert.equal(
    scan([{ ...task, due_date: new Date(time + minute).toISOString() }], time + minute).length,
    1,
  )
})

test('排除回收站、已完成、未设置提醒和无效截止时间', () => {
  for (const patch of [
    { deleted_at: 'x' },
    { status: 'done' },
    { reminder_minutes: null },
    { due_date: 'x' },
  ])
    assert.equal(latestReminder({ ...task, ...patch }, time), undefined)
})

test('系统通知切换到页内提醒时尊重已响铃和正在延后的记录', () => {
  const delivered = { ...task, reminded_at: time }
  assert.equal(latestReminder(delivered, time + minute), undefined)
  const delayed = { ...delivered, snoozed_until: time + 18 * minute }
  assert.equal(latestReminder(delayed, time + 16 * minute), undefined)
  assert.equal(latestReminder(delayed, time + 20 * minute).stamp, delayed.snoozed_until)
  assert.equal(latestReminder(delivered, time + 16 * minute).stamp, time + 15 * minute)
})

test('浏览器存储不可用时，同页仍能合并重复提醒', () => {
  const scan = reminderQueue(() => {
    throw Error('unavailable')
  })
  const tasks = [task, { ...task, id: 11 }, task]
  assert.equal(scan(tasks, time + 4 * minute).length, 2)
  assert.equal(scan(tasks, time + 5 * minute).length, 0)
})
