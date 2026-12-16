import { test } from 'node:test'
import assert from 'node:assert/strict'
import { day, parse, local } from '../src/data.ts'
test('Chinese quick entry', () => {
  const t = parse('明天下午3点完成项目 #学习 !高')
  assert.equal(t.title, '完成项目')
  assert.deepEqual(t.tags, ['学习'])
  assert.equal(t.priority, 'high')
  assert.equal(local(t.due_date), day(new Date(), 1) + 'T15:00')
})
test('date without time never gets a fake deadline', () => {
  const t = parse('后天复习')
  assert.equal(t.planned_date, day(new Date(), 2))
  assert.equal(t.due_date, null)
})
test('year boundary', () => assert.equal(day('2026-12-31T00:00', 1), '2027-01-01'))
