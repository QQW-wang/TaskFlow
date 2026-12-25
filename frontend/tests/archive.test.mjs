import test from 'node:test'
import assert from 'node:assert/strict'
import { seal, unseal, validate, csv, subset } from '../src/archive.ts'
import { randomUUID } from 'node:crypto'

const archive = {
  format: 1,
  created: Date.now(),
  records: [
    { kind: 'project', uid: 'a'.repeat(32), value: { name: '示例', color: '#ffaa88' } },
    {
      kind: 'task',
      uid: 'b'.repeat(32),
      value: {
        title: '=1+1',
        project: 'a'.repeat(32),
        status: 'done',
        previous_status: 'todo',
        priority: 'low',
        description: '中文，emoji🌙',
        tags: [],
        subtasks: [{ title: '步骤', done: true }],
        created_at: new Date().toISOString(),
        completed_at: null,
        deleted_at: null,
        repeat_rule: null,
        reminder_minutes: null,
        planned_date: null,
        due_date: null,
        sort_order: 0,
      },
    },
    {
      kind: 'focus',
      uid: 'c'.repeat(32),
      value: { minutes: 20, finished_at: new Date().toISOString(), task: 'b'.repeat(32) },
    },
  ],
}
test('encrypted archive, wrong password and tampering', async () => {
  const password = randomUUID()
  const data = await seal(archive, password)
  assert(!data.includes('示例'))
  assert.deepEqual(await unseal(data, password), archive)
  await assert.rejects(unseal(data, randomUUID()))
  const index = data.length - 9
  await assert.rejects(
    unseal(
      data.slice(0, index) + (data[index] === 'X' ? 'Y' : 'X') + data.slice(index + 1),
      password,
    ),
  )
})
test('reference validation, scoped restore, CSV quoting', () => {
  assert.throws(() => validate({ ...archive, records: archive.records.slice(1) }))
  assert.throws(() => validate({ ...archive, format: 2 }))
  assert.equal(subset(archive, 'project').records.length, 1)
  assert.equal(subset(archive, 'task').records.length, 2)
  assert.equal(validate(subset(archive, 'focus')).records.length, 3)
  assert(csv(archive).includes("'=1+1"))
})
test('兼容无日程的旧备份，拒绝无效日程', () => {
  const copy = structuredClone(archive)
  const task = copy.records[1].value
  validate(copy)
  task.planned_date = '2027-01-02'
  task.schedule = { start: '10:15', minutes: 35, alerts: [] }
  assert(csv(validate(copy)).includes('10:15'))
  task.schedule.start = '27:16'
  assert.throws(() => validate(copy))
  task.schedule.start = null
  task.schedule.alerts = [-15]
  assert.throws(() => validate(copy))
})
