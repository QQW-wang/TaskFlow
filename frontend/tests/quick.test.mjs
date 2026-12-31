import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parse, local } from '../src/data.ts'

const now = new Date(2026, 11, 31, 12).getTime()
test('本周和下周从本地周一开始，跨年与周日', () => {
  assert.equal(parse('本周一复盘', now).planned_date, '2026-12-28')
  assert.equal(parse('下周一复盘', now).planned_date, '2027-01-04')
  assert.equal(parse('本周天复盘', now).planned_date, '2027-01-03')
  assert.equal(parse('下周日复盘', new Date(2027, 0, 3).getTime()).planned_date, '2027-01-10')
})
test('时长和提醒填入已有日程字段', () => {
  const d = parse('下周一下午三点半写报告 预计45分钟 提前10分钟提醒 #研究 !高', now)
  assert.equal(d.title, '写报告')
  assert.equal(d.priority, 'high')
  assert.deepEqual(d.tags, ['研究'])
  assert.equal(local(d.due_date), '2027-01-04T15:30')
  assert.equal(d.reminder_minutes, 10)
  assert.deepEqual(d.schedule, { start: null, minutes: 45, alerts: [] })
  assert.equal(d.review, true)
})
test('异常、空标题和歧义需复核并保留完整原文', () => {
  for (const raw of [
    '明天25:99提交',
    '今天9:6会议',
    '明天15:00或16:00讨论',
    '今天明天上课',
    '读书 预计0分钟',
    '写作 预计1441分钟',
    '复习 提前10分钟提醒',
    '今天09:00打卡 提前10081分钟提醒',
    '今天下午三点半',
    '明天九点十五分开会',
  ]) {
    const d = parse(raw, now)
    assert.equal(d.title, raw)
    assert.equal(d.review, true, raw)
    assert.equal(d.due_date, null)
    assert.equal(d.schedule, undefined)
  }
})
test('普通添加、标签和旧时间格式', () => {
  assert.equal(parse('整理下周的清单', now).review, false)
  assert.equal(local(parse('今天09:00提交', now).due_date), '2026-12-31T09:00')
  assert.equal(local(parse('明天下午两点半开会', now).due_date), '2027-01-01T14:30')
  assert.equal(parse('读书 #明天', now).planned_date, null)
  assert.equal(parse('读书 预计30分钟', now).schedule.minutes, 30)
})
