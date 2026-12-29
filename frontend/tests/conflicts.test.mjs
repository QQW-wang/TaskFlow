import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fillOrdinary, needsReview } from '../src/conflicts.ts'

const edit = {
  ticket: 'first',
  kind: 'task',
  ordinary: true,
  phone: { title: '手机' },
  pc: { title: '电脑' },
}

test('批量填入仅影响未选普通修改，保留手工选择', () => {
  const original = { first: 'pc' }
  const rows = [edit, { ...edit, ticket: 'second' }, { ...edit, ticket: 'third' }]
  assert.deepEqual(fillOrdinary(rows, original, 'phone'), {
    first: 'pc',
    second: 'phone',
    third: 'phone',
  })
  assert.deepEqual(original, { first: 'pc' })
})

test('旧电脑、永久删除、回收站、项目和排程均保留逐条确认', () => {
  for (const change of [
    { ordinary: undefined },
    { pc: null },
    { phone: null },
    { pc: { deleted_at: '2030-01-01' } },
    { kind: 'project' },
    { kind: 'focus' },
    { ordinary: false, phone: { planned_date: '2030-01-01' } },
  ]) {
    const row = { ...edit, ...change }
    assert.ok(needsReview(row))
    assert.deepEqual(fillOrdinary([row], {}, 'pc'), {})
  }
})
