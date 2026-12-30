// Mount setup scripts with a synthetic mobile bridge and render key views without a browser.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { compileScript, parse } from 'vue/compiler-sfc'
import { createRenderer, nextTick, ref, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import ts from 'typescript'
import * as archive from '../src/archive.ts'
import * as data from '../src/data.ts'
import * as autoplan from '../src/autoplan.ts'
import * as planner from '../src/planner.ts'
import * as conflicts from '../src/conflicts.ts'
import * as focusNow from '../src/focusNow.ts'
import * as device from '../src/device.ts'

function compilePanel(name, api, inlineTemplate = false) {
  const source = readFileSync(new URL('../src/' + name + '.vue', import.meta.url), 'utf8')
  const script = compileScript(parse(source).descriptor, { id: name, inlineTemplate }).content
  const { outputText } = ts.transpileModule(script, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  })
  const require = createRequire(import.meta.url)
  const mocks = {
    './archive': archive,
    './autoplan': autoplan,
    './planner': planner,
    './conflicts': conflicts,
    './focusNow': focusNow,
    './device': device,
    './data': { ...data, mobile: true, api },
  }
  const exports = {}
  new Function('exports', 'require', outputText)(exports, (key) =>
    key.endsWith('.vue') ? { default: () => null } : (mocks[key] ?? require(key)),
  )
  return exports.default
}

function panel(name, props, api, context) {
  const component = compilePanel(name, api)
  const setup = component.setup
  let bindings
  component.setup = (props, context) => {
    bindings = setup(props, context)
    return () => null
  }
  const renderer = createRenderer({
    createComment: () => ({}),
    insert() {},
    remove() {},
    parentNode: () => ({}),
    nextSibling() {},
  })
  const app = renderer.createApp({ render: () => h(component, props.value) })
  app.mount({})
  context.after(() => app.unmount())
  return bindings
}

test('排程预览默认跳过改期和晚于截止的任务，只写入勾选项，数据刷新使旧预览失效', async (t) => {
  const now = Date.now()
  const tasks = [1, 2, 3].map((id) => ({
    id,
    title: '复习' + id,
    planned_date: data.day(now, id === 2 ? -1 : 1),
    due_date: id === 3 ? '2020-01-01T08:00:00Z' : null,
    tags: [],
    subtasks: [],
    status: 'todo',
  }))
  const calls = []
  let undo
  const props = ref({ tasks, sessions: [], now, onApplied: (v) => (undo = v) })
  const s = panel('AutoPlan', props, async (...args) => calls.push(args), t)
  s.generate()
  assert.deepEqual(s.picked.value, [1])
  assert.equal(calls.length, 0)
  assert.equal(s.minutes.value, 30)
  props.value.tasks = tasks.slice()
  await nextTick()
  assert.equal(s.preview.value, undefined)
  await s.apply()
  assert.equal(calls.length, 0)
  s.generate()
  await s.apply()
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0], '/tasks/plan')
  assert.deepEqual(
    calls[0][2].changes.map((c) => c.id),
    [1],
  )
  assert.deepEqual(undo, autoplan.reversePlan(calls[0][2].changes))
  const html = await renderToString(h(compilePanel('AutoPlan', null, true), props.value))
  assert.match(html, /生成排程预览/)
})
test('学习拆解只填入空草稿，保留已有手写步骤', (t) => {
  const props = ref({
    task: { title: '复习数学' },
    tasks: [],
    sessions: [],
    projects: [],
    reminders: false,
  })
  const s = panel('Editor', props, null, t)
  s.insertSteps()
  assert.equal(s.draft.value.subtasks.length, 4)
  s.draft.value.subtasks[0].title = '指定内容'
  s.insertSteps()
  assert.equal(s.draft.value.subtasks[0].title, '指定内容')
  assert.equal(props.value.task.subtasks, undefined)
})
test('新建任务留空时长可参与预测，手填 30 分钟会保留', async (t) => {
  const calls = []
  const props = ref({
    task: { title: '下次复习' },
    tasks: [],
    sessions: [],
    projects: [],
    reminders: false,
  })
  const s = panel('Editor', props, async (...args) => calls.push(args), t)
  await s.save()
  assert.equal(calls[0][2].schedule, null)
  s.minutes.value = 30
  await s.save()
  assert.equal(calls[1][2].schedule.minutes, 30)
})
test('时间轴给出空档，确认才移动指定任务并保留其提醒', async (t) => {
  const now = Date.parse('2028-02-29T08:00')
  const tasks = [1, 2].map((id) => ({
    id,
    title: '任务' + id,
    planned_date: '2028-02-29',
    tags: [],
    subtasks: [],
    status: 'todo',
    schedule: { start: '09:00', minutes: 30, alerts: [10] },
  }))
  const changes = []
  const props = ref({
    tasks,
    sessions: [],
    now,
    onPatch: (task, patch) => changes.push([task.id, patch]),
  })
  const s = panel('Plan', props, null, t)
  assert.equal(s.conflicts.value, 2)
  s.selected.value = 2
  assert.equal(s.opening.value.at, 570)
  s.acceptOpening(tasks[0])
  assert.equal(changes.length, 0)
  s.acceptOpening(tasks[1])
  assert.deepEqual(changes, [
    [2, { planned_date: '2028-02-29', schedule: { start: '09:30', minutes: 30, alerts: [10] } }],
  ])
  const html = await renderToString(h(compilePanel('Plan', null, true), props.value))
  assert.match(html, /查找空档/)
  assert.match(html, /单项建议/)
})
test('预览跨过开始时间后拒绝保存，重新生成后若接口拒绝则刷新数据', async (t) => {
  let now = Date.parse('2028-02-29T07:59')
  t.mock.method(Date, 'now', () => now)
  const tasks = [{ id: 1, title: '任务1', tags: [], subtasks: [], status: 'todo' }]
  let calls = 0,
    refresh = 0
  const props = ref({ tasks, sessions: [], now, onRefresh: () => refresh++ })
  const s = panel(
    'AutoPlan',
    props,
    async () => {
      calls++
      throw Error('时段已占用')
    },
    t,
  )
  s.generate()
  now += 3 * 60000
  await s.apply()
  assert.match(s.problem.value, /过去/)
  assert.equal(calls, 0)
  s.generate()
  await s.apply()
  assert.equal(calls, 1)
  assert.equal(refresh, 1)
  assert.equal(s.preview.value, undefined)
  assert.match(s.problem.value, /时段已占用/)
})
test('完整替换前本机数据有变化时取消确认，刷新差异，不提交恢复', async (t) => {
  globalThis.window = {
    TaskFlowMobile: { listenerStatus: () => '{}', remindersEnabled: () => false },
    setInterval: () => 0,
  }
  const snapshot = { format: 1, created: 1, records: [] }
  let local = snapshot
  const calls = []
  const s = panel(
    'SafetyPanel',
    ref({}),
    async (path) => {
      calls.push(path)
      if (path === '/backups/baseline') return { archive: local, baseline: 'f'.repeat(64) }
      return path === '/backups/current' ? local : []
    },
    t,
  )
  await s.showPreview(snapshot)
  s.mode.value = 'replace'
  s.confirm.value = true
  local = {
    ...snapshot,
    records: [
      { kind: 'project', uid: 'a'.repeat(32), value: { name: '新增项目', color: '#332211' } },
    ],
  }
  await assert.rejects(s.execute(), /已刷新对比/)
  assert.equal(s.confirm.value, false)
  assert.equal(s.difference.value.outside, 1)
  assert(!calls.includes('/backups/restore'))
})

test('等待替换核对时取消、切换范围或改选备份都使旧确认失效', async (t) => {
  globalThis.window = {
    TaskFlowMobile: { listenerStatus: () => '{}', remindersEnabled: () => false },
    setInterval: () => 0,
  }
  const snapshot = { format: 1, created: 1, records: [] }
  const calls = []
  let finish
  const s = panel(
    'SafetyPanel',
    ref({}),
    async (path) => {
      calls.push(path)
      if (path === '/backups/baseline')
        return new Promise((resolve) => {
          finish = resolve
        })
      return path === '/backups/current' ? snapshot : []
    },
    t,
  )
  for (const change of [
    () => s.reset(),
    () => {
      s.scope.value = 'task'
    },
    () => {
      s.preview.value = { ...snapshot, created: 2 }
    },
    () => {
      s.mode.value = 'merge'
      s.mode.value = 'replace'
    },
  ]) {
    await s.showPreview(snapshot)
    s.mode.value = 'replace'
    s.confirm.value = true
    const pending = s.execute()
    change()
    finish({ archive: snapshot, baseline: 'f'.repeat(64) })
    await assert.rejects(pending, /重新预览并确认/)
    assert.equal(s.confirm.value, false)
  }
  assert(!calls.includes('/backups/restore'))
})

test('旧版倒计时升级后复用同一标识，重试不覆盖其他页面新开的一轮', async (t) => {
  const original = { window: globalThis.window, localStorage: globalThis.localStorage }
  let raw = JSON.stringify([15, 900, Date.now() - 2000, 7])
  globalThis.window = { setInterval: () => 0, addEventListener() {}, removeEventListener() {} }
  globalThis.localStorage = {
    getItem: () => raw,
    setItem: (_, value) => {
      raw = value
    },
  }
  const calls = []
  const next = [25, 1500, Date.now() + 1500000, null, 'a'.repeat(32)]
  const s = panel(
    'Insights',
    ref({ mode: '专注', tasks: [], sessions: [], user: 1, now: Date.now() }),
    async (path, method, payload) => {
      calls.push(payload)
      if (calls.length === 1) throw Error('模拟超时')
      raw = JSON.stringify(next)
    },
    t,
  )
  t.after(() => Object.assign(globalThis, original))
  await s.tick()
  assert.equal(s.seconds.value, 0)
  assert.match(calls[0].session_id, /^[a-f0-9]{32}$/)
  assert.equal(JSON.parse(raw)[4], calls[0].session_id)
  s.toggle()
  await s.tick()
  assert.deepEqual(calls[1], calls[0])
  assert.deepEqual(JSON.parse(raw), next)
  assert.equal(s.end.value, next[2])
})

test('冲突列表刷新后不提交过期选择', async (t) => {
  const props = ref({ state: { paired: true, conflicts: [{ ticket: 'a' }, { ticket: 'b' }] } })
  const s = panel('SyncPanel', props, null, t)
  s.choices.value = { a: 'phone', b: 'pc' }
  assert(s.ready.value)
  props.value = { state: { paired: true, conflicts: [{ ticket: 'b' }, { ticket: 'c' }] } }
  await nextTick()
  assert.deepEqual(s.choices.value, { b: 'pc' })
  assert(s.changed.value)
  assert.equal(s.remaining.value, 1)
  assert(!s.ready.value)
  s.pendingOnly.value = true
  props.value = { state: { paired: true, conflicts: [] } }
  await nextTick()
  assert(!s.changed.value)
  assert(!s.pendingOnly.value)
  assert.deepEqual(s.choices.value, {})
})

test('万条任务按计划日和截止日分组，同一天只显示一次，搜索保留排序', (t) => {
  const tasks = Array.from({ length: 10000 }, (_, i) => ({
    id: i + 1,
    title: '测试' + i,
    tags: [],
    planned_date: '2028-01-12',
    due_date: new Date(2028, 0, i % 2 ? 12 : 13, 12).toISOString(),
  }))
  const s = panel(
    'Workspace',
    ref({
      tasks,
      projects: [],
      loading: false,
      view: '今天',
      title: '今天',
      project: null,
      now: new Date(2028, 0, 12).getTime(),
    }),
    null,
    t,
  )
  const count = (day) => s.days.value.find((d) => d.date === day).items.length
  assert.equal(count('2028-01-12'), 10000)
  assert.equal(s.days.value.find((d) => d.date === '2028-01-12').items[0].id, 10000)
  assert.equal(count('2028-01-13'), 5000)
  s.search.value = '测试9999'
  assert.equal(count('2028-01-12'), 1)
  assert.equal(count('2028-01-13'), 0)
})

function workspace(t, tasks, overrides = {}) {
  const props = ref({
    tasks,
    projects: [],
    loading: false,
    view: '今天',
    title: '今天',
    project: null,
    now: new Date(2028, 11, 31, 12, 0).getTime(),
    ...overrides,
  })
  return panel('Workspace', props, null, t)
}
const row = (id, values = {}) => ({
  id,
  title: '任务' + id,
  tags: [],
  status: 'todo',
  priority: 'medium',
  planned_date: '2028-12-31',
  ...values,
})
test('周视图跨年、跨月，点选改期只写计划日', (t) => {
  const task = row(1, {
    due_date: '2029-01-02T09:30:00',
    schedule: { start: '16:00', minutes: 30 },
  })
  const calls = []
  const s = workspace(t, [task], { onPatch: (task, patch) => calls.push([task.id, patch]) })
  s.showMode(2)
  s.weekly.value = true
  assert.equal(s.days.value.length, 7)
  assert.equal(s.days.value[0].date, '2028-12-25')
  assert.equal(s.agenda.value[0].time, '16:00')
  s.moving.value = 1
  s.shift(1)
  assert.equal(s.days.value[0].date, '2029-01-01')
  s.selectDay('2029-01-02')
  assert.deepEqual(calls, [[1, { planned_date: '2029-01-02' }]])
  assert.equal(s.agenda.value[0].deadline, '09:30')
  s.weekly.value = false
  s.shift(-1)
  assert.equal(s.cursor.value, '2028-12-01')
  s.shift(1)
  assert.equal(s.cursor.value, '2029-01-01')
})
test('今日概览排除已完成，四象限按本地日期分类并尊重筛选', (t) => {
  const tasks = [
    row(1, { priority: 'high', due_date: '2028-12-30T12:00:00' }),
    row(2, { priority: 'high', schedule: { start: '14:00' } }),
    row(3, { due_date: '2028-12-31T13:00:00' }),
    row(4),
    row(5, { status: 'done', due_date: '2028-12-31T12:30:00' }),
  ]
  const s = workspace(t, tasks, { sessions: [{ minutes: 25, finished_at: '2028-12-31T11:00:00' }] })
  assert.equal(s.overdue.value, 1)
  assert.equal(s.nextEvent.value.task.id, 3)
  assert.equal(s.focusMinutes.value, 25)
  assert.deepEqual(
    s.quadrants.value.map((b) => b.items.map((r) => r.id)),
    [[1], [2], [3], [4]],
  )
  s.priority.value = 'high'
  assert.deepEqual(
    s.quadrants.value.map((b) => b.items.length),
    [1, 1, 0, 0],
  )
})
test('今天的日历允许查看全部任务，项目日历不混入其他项目', (t) => {
  const second = row(2, { planned_date: '2029-01-02' })
  for (const project of [null, 7]) {
    const s = workspace(t, [row(1)], { project, allTasks: [row(1), second] })
    s.showMode(2)
    s.selectDay('2029-01-02')
    assert.equal(s.agenda.value.length, project ? 0 : 1)
  }
})

test('渲染今日概览与七日趋势，包含接下来的安排和专注记录', async () => {
  const now = new Date(2028, 11, 31, 12).getTime()
  const sessions = [{ minutes: 45, finished_at: '2028-12-31T10:00:00' }]
  const tasks = [row(1, { schedule: { start: '14:30', minutes: 20, alerts: [] }, subtasks: [] })]
  const home = await renderToString(
    h(compilePanel('Workspace', null, true), {
      tasks,
      now,
      sessions,
      projects: [],
      project: null,
      loading: false,
      title: '今天',
      view: '今天',
    }),
  )
  assert.match(home, /下一项 · 14:30 开始/)
  assert.match(home, /四象限/)
  assert.match(home, /专注分钟<\/small><b>45<\/b>/)
  const report = await renderToString(
    h(compilePanel('Insights', null, true), {
      tasks,
      now,
      sessions,
      user: 1,
      mode: '统计',
    }),
  )
  assert.match(report, /七日趋势/)
  assert.match(report, /2028-12-31 · 完成 0 项 · 专注 45 分钟/)
})
