// Run from the repository root after android/build.py --mobile. No server or phone needed.
import { spawn, execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve, delimiter } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const tmp = resolve('.tmp/mobile-tests')
mkdirSync(tmp, { recursive: true })
const jdk = (name) => join(process.env.JAVA_HOME, 'bin', name)
const jar = resolve('.tmp/android-json.jar')
assert.equal(
  createHash('sha256').update(readFileSync(jar)).digest('hex'),
  'dfb7bae2f404cfe0b72b4d23944698cb716b7665171812a0a4d0f5926c0fac79',
)
execFileSync(jdk('javac'), [
  '--release',
  '8',
  '-encoding',
  'UTF-8',
  '-cp',
  jar,
  '-d',
  tmp,
  ...[
    'Rules',
    'Tasks',
    'Inbox',
    'Store',
    'Reminders',
    'Capture',
    'ListenerLink',
    'SyncData',
    'SyncPeer',
  ].map((name) => 'android/mobile/src/' + name + '.java'),
  'android/mobile/test/Driver.java',
  'android/mobile/test/ListenerLinkTest.java',
])
execFileSync(jdk('java'), ['-ea', '-cp', tmp, 'local.taskflow.mobile.ListenerLinkTest'], {
  stdio: 'inherit',
})
execFileSync(jdk('jar'), ['xf', resolve('dist/TaskFlow-Mobile-2.4.apk'), 'assets/mobile.html'], {
  cwd: tmp,
})
const html = readFileSync(join(tmp, 'assets/mobile.html'), 'utf8')
const driver = spawn(
  jdk('java'),
  ['-cp', [tmp, jar].join(delimiter), 'local.taskflow.mobile.Driver'],
  { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] },
)
const lines = createInterface({ input: driver.stdout })[Symbol.asyncIterator]()
const db = new DatabaseSync(':memory:')
let tail = Promise.resolve()
function request(path, method = 'GET', data = {}) {
  const result = tail.then(async () => {
    db.exec('BEGIN')
    try {
      driver.stdin.write(JSON.stringify({ path, method, data }) + '\n')
      for (;;) {
        const line = await lines.next()
        assert(!line.done, 'JVM stopped')
        const message = JSON.parse(line.value)
        if (!message.sql) {
          db.exec(message.error ? 'ROLLBACK' : 'COMMIT')
          return message
        }
        const stmt = db.prepare(message.sql)
        stmt.setReturnArrays(true)
        const rows = stmt.all(...message.params)
        driver.stdin.write(JSON.stringify(rows) + '\n')
      }
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
  })
  tail = result
  return result
}
async function api(...args) {
  const result = await request(...args)
  assert(!result.error, result.error)
  return result.data
}
async function logic() {
  await api('create')
  const parse = (text) => api('parse', 'POST', { text, received: '2026-12-31T10:31:00Z' })
  assert.equal((await parse('请大家明天下午三点半前提交实验报告')).due_date, '2027-01-01T07:30:00Z')
  assert.equal((await parse('请下周一上午10:20开会')).planned_date, '2027-01-04')
  for (const text of [
    '请取消明天下午3点的会议',
    '请明天三点提交报告',
    '请明天和后天晚上八点开会',
    '请明天10:00和12:00开会',
    '请今天上午8点开会',
    '请2月31日下午4点开会',
    '请明天下午26点开会',
    '请提交材料',
  ]) {
    assert.equal((await parse(text)).clear, false, text)
  }
  assert.equal(await parse('请提交验证码123456'), null)
  assert.equal(await parse('今晚吃什么'), null)
  assert.equal((await parse('明天上午九点到北门')).clear, false)
  assert.equal((await parse('有空帮我拿一下快递')).clear, false)
  assert.equal((await parse('请勿明天下午三点提交')).clear, false)
  const project = await api('/projects', 'POST', { name: '课程', color: '#aabbcc' })
  const t = await api('/tasks', 'POST', {
    title: '复习',
    planned_date: '2028-01-31',
    repeat_rule: 'monthly',
    project_id: project.id,
    status: 'in_progress',
    subtasks: [{ title: '习题', done: true }],
  })
  const task = '/tasks/' + t.id
  for (const status of ['done', 'in_progress', 'done']) await api(task, 'PATCH', { status })
  const [next, prev] = await api('/tasks')
  assert.equal((await api('/tasks')).length, 2)
  assert.equal(next.planned_date, '2028-02-29')
  assert.equal(next.subtasks[0].done, false)
  assert.equal(prev.previous_status, 'in_progress')
  assert.equal(prev.subtasks[0].done, true)
  assert((await request(task, 'PATCH', { title: '  ' })).error)
  await api(task, 'DELETE')
  await api('/projects/' + project.id, 'DELETE')
  await api(task + '/restore', 'POST')
  for (const row of await api('/tasks')) {
    assert.equal(row.project_id, null)
    assert.equal(row.deleted_at, null)
    await api('/tasks/' + row.id, 'DELETE')
    await api('/tasks/' + row.id + '/purge', 'DELETE')
  }
  await api('/focus', 'POST', { minutes: 15, task_id: null })
  assert.equal((await api('/focus'))[0].minutes, 15)
  const event = (text, source = '课程群', age = 0) => api('event', 'POST', { text, source, age })
  const text = '请大家明天下午三点前提交实验报告'
  assert.equal(await event(text), 'filtered')
  await api('/qq/settings', 'PUT', { sources: ['课程群'], mode: 'review' })
  assert.equal(await event(text, '课程群2'), 'filtered')
  assert.equal(await event(text), 'pending')
  let item = (await api('/qq/inbox'))[0]
  assert.equal(item.title, '提交实验报告')
  await api('/qq/inbox/' + item.id, 'POST', { action: 'ignore' })
  assert.equal((await api('/qq/inbox')).length, 0)
  assert.equal(await event(text + ' '), 'duplicate')
  await api('/qq/settings', 'PUT', { sources: ['课程群'], mode: 'smart' })
  assert.equal(await event('请明天下午三点前提交答案', '课程群', 600), 'pending')
  assert.equal(await event('请明天下午三点前提交密码'), 'filtered')
  const auto = '请明晚八点填写报名表'
  assert.equal(await event(auto), 'automatic')
  assert.equal(await event(auto), 'duplicate')
  assert.equal((await api('/tasks'))[0].title, '填写报名表')
  assert.equal((await api('/qq/summary')).automatic[0], 1)
  await api('/qq/settings', 'PUT', { sources: [], mode: 'smart' })
  assert.equal(await event('请明晚八点提交文件'), 'filtered')
  const deadline = '2028-01-09T16:00:00Z'
  const trigger = Date.parse(deadline) - 600000
  const alarm = await api('/tasks', 'POST', {
    title: '准时下班',
    due_date: deadline,
    reminder_minutes: 10,
  })
  const alarms = (now) => api('alarms', 'POST', { now })
  assert.deepEqual(await alarms(trigger - 1), { next: trigger, count: 0 })
  await api('/tasks/' + alarm.id, 'PATCH', { status: 'done' })
  assert.equal((await alarms(trigger)).count, 0)
  await api('/tasks/' + alarm.id, 'PATCH', { status: 'todo' })
  assert.equal((await alarms(trigger)).count, 1)
  assert.equal((await alarms(trigger + 1)).count, 0)
  await api('/tasks/' + alarm.id, 'PATCH', { reminder_minutes: 0 })
  assert.equal((await alarms(trigger)).next, Date.parse(deadline))
  await api('/tasks/' + alarm.id, 'DELETE')
  assert.equal((await alarms(Date.parse(deadline))).count, 0)
  console.log('Mobile Java + SQLite OK')
}
async function captureTests() {
  // Upgrade existing v1 and v2 databases without rewriting local entries.
  const before = db.prepare('SELECT * FROM entries ORDER BY id').all()
  assert(before.length > 0)
  db.exec('DROP TABLE qq_seen; DROP TABLE sync_map')
  await api('upgrade')
  assert.deepEqual(db.prepare('SELECT * FROM entries ORDER BY id').all(), before)
  db.exec("INSERT INTO qq_seen(digest, last_ms) VALUES ('synthetic', 100)")
  db.exec('DROP TABLE sync_map')
  await api('upgrade', 'POST', { from: 2 })
  assert.equal(db.prepare('SELECT last_ms FROM qq_seen').get().last_ms, 100)
  assert.deepEqual(db.prepare('SELECT * FROM entries ORDER BY id').all(), before)
  db.exec('DELETE FROM entries; DELETE FROM qq_seen')
  const names = ['课程群', '项目群', '小王']
  const config = { sources: [...names, '课程群'], mode: 'smart', keywords: ['排练'] }
  assert.deepEqual((await api('/qq/settings', 'PUT', config)).sources, names)
  const capture = (data) => api('capture', 'POST', data)
  const base = Date.now() + 10
  const body = '请明天下午三点提交周报'
  for (const title of ['课程群2', 'XX课程群', 'QQ', '']) {
    await capture({ title, body })
  }
  await capture({ title: '课程群', body, posted: base - 10000 })
  assert.equal((await api('/tasks')).length, 0)
  await Promise.all(
    Array.from({ length: 120 }, (_, i) =>
      capture({
        title: ['[3条]课程群', '项目群（2条新消息）', '小王'][i % 3],
        body: body + Math.floor(i / 3),
        posted: base + i,
      }),
    ),
  )
  let tasks = await api('/tasks')
  assert.equal(tasks.length, 120)
  for (const name of names)
    assert.equal(tasks.filter((t) => t.description === '来自 QQ · ' + name).length, 40)
  const batch = {
    title: '项目群',
    messages: [
      { text: '请明天上午10:00发布新版', time: base + 500 },
      { text: '请明天上午10:30填写验证码', time: base + 510 },
      { text: '帮我把附件传给老师', time: base + 520 },
      { text: '今晚排练', time: base + 530 },
      { text: '再见', time: base + 540 },
    ],
  }
  await capture(batch)
  batch.messages.push({ text: '请明天上午11:00登记名单', time: base + 600 })
  await capture(batch)
  await capture(batch)
  assert.equal((await api('/tasks')).length, 122)
  assert.equal((await api('/qq/summary')).pending[0], 2)
  const grouped = { title: '小王', body: '记得带伞\n请明天上午9点打印文件' }
  await capture(grouped)
  await capture(grouped)
  assert.equal((await api('/tasks')).length, 123)
  assert.equal((await api('/qq/summary')).pending[0], 3)
  const lines = {
    title: '课程群',
    messages: [{ text: '请明晚八点收集资料' }, { text: '请明晚九点汇总名单' }],
    lines: true,
  }
  await capture(lines)
  await capture({ ...lines, messages: [lines.messages[1], { text: '请明天上午九点报到' }] })
  assert.equal((await api('/tasks')).length, 126)
  await capture({ title: '课程群', body, posted: base + 1000 })
  await capture({ title: '课程群', body, posted: base + 1100 })
  await capture({ title: '课程群', body, posted: base + 122000 })
  assert.equal((await api('/tasks')).length, 128)
  await api('/qq/settings', 'PUT', { ...config, sources: ['项目群'] })
  assert.equal(await capture({ title: '小王', body }), '聊天标题未匹配')
  assert.equal((await api('/tasks')).length, 128)
  assert.equal((await api('/qq/inbox')).length, 131)
  console.log(
    'QQ capture OK: 120 alternating events, unread counts, batches, replays, filters and repeat requests',
  )
}
async function ui() {
  // Discard synthetic fixtures. Render the actual signed APK document, including its CSP.
  db.exec('DELETE FROM entries; DELETE FROM qq_seen')
  const browser = await chromium.launch({ channel: 'msedge', headless: true })
  try {
    const page = await browser.newPage({
      viewport: { width: 375, height: 810 },
      isMobile: true,
      hasTouch: true,
    })
    const errors = [],
      remote = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text())
    })
    page.setDefaultTimeout(5000)
    const url = 'https://appassets.androidplatform.net/'
    await page.route('**/*', (route) => {
      if (route.request().url() === url)
        return route.fulfill({ contentType: 'text/html;charset=utf-8', body: html })
      remote.push(route.request().url())
      return route.abort()
    })
    await page.exposeFunction('nativeCall', async (path, method, data) =>
      JSON.stringify(await request(path, method, JSON.parse(data))),
    )
    await page.addInitScript(() => {
      const state = { granted: false, phase: 'idle', stage: 'initial', android: '13', vivo: true }
      window.setListener = (patch) => {
        Object.assign(state, patch)
        window.dispatchEvent(new Event('taskflow-resume'))
      }
      window.TaskFlowMobile = {
        syncStatus: () => JSON.stringify(sync),
        syncCommand: (action, input) => {
          if (action === 'pair') Object.assign(sync, { paired: true, account: '同步测试' })
          if (action === 'run') {
            if (!sync.last) Object.assign(sync, { last: Date.now(), revision: 1 })
            else
              sync.conflicts =
                JSON.parse(input).test === 'pc'
                  ? []
                  : [
                      {
                        ticket: 'test',
                        kind: 'task',
                        phone: { title: '手机版本' },
                        pc: { title: '电脑版本' },
                      },
                    ]
          }
          if (action === 'forget') Object.assign(sync, { paired: false, auto: false })
          if (action === 'auto') sync.auto = input === 'on'
        },
        request: window.nativeCall,
        remindersEnabled: () => false,
        manageReminders: () => {},
        listenerStatus: () => JSON.stringify(state),
        repairListener: () => {
          Object.assign(state, { phase: 'waiting', attempts: 1, repair: true })
          return JSON.stringify(state)
        },
        openAppSettings: () => {
          window.appInfoOpened = true
        },
        openAccessSettings: () =>
          window.setListener({ granted: true, phase: 'connected', stage: 'connected' }),
      }
      const sync = { paired: false, conflicts: [] }
    })
    const btn = (name) => page.getByRole('button', { name, exact: true }).first().click()
    const dock = (name) => page.locator('.dock button').filter({ hasText: name }).click()
    const snap = (name) => page.screenshot({ path: join(tmp, name + '.png') })
    const closeToast = async () => {
      if (await page.locator('.toast').isVisible()) await btn('关闭提示')
    }
    await page.goto(url)
    await dock('我的')
    await page.locator('dialog').getByText('跨端同步').click()
    await page.getByLabel('电脑配对码').fill('synthetic')
    await btn('配对电脑')
    await btn('确认合并并同步')
    await page.getByRole('checkbox').check()
    await btn('立即同步')
    await page.getByText('保留电脑版本').click()
    await btn('确认选择并同步')
    await btn('断开连接并保留本机数据')
    await page.getByLabel('电脑配对码').waitFor()
    await snap('sync')
    await btn('关闭')
    await closeToast()
    await page.locator('.quick input').fill('离线阅读')
    await page.locator('.quick input').press('Enter')
    await page.locator('.task strong').getByText('离线阅读').waitFor()
    await page.reload()
    await btn('完成离线阅读')
    await page.locator('.done').waitFor()
    await closeToast()
    await dock('QQ 收件箱')
    await btn('开启通知使用权')
    await page.getByText('授权状态 · 已授权', { exact: false }).waitFor()
    await page.getByPlaceholder('例如 数据库课程群').fill('课程群')
    await btn('＋ 添加聊天')
    await page.getByPlaceholder('例如 数据库课程群').fill('项目群\n小王\n项目群')
    await btn('＋ 添加聊天')
    assert.equal(await page.locator('.chat-row').count(), 3)
    await btn('移除 小王')
    await page.getByPlaceholder('例如 周报，排练，交图').fill('排练，周报')
    await page.locator('.qq select').selectOption('smart')
    await btn('保存设置')
    await closeToast()
    await page.getByText('已保存 2 个聊天', { exact: false }).waitFor()
    assert.deepEqual((await api('/qq/settings')).sources, ['课程群', '项目群'])
    assert.deepEqual((await api('/qq/settings')).keywords, ['排练', '周报'])
    await page.reload()
    await dock('QQ 收件箱')
    await btn('连接设置')
    await page.locator('.chat-row').nth(1).waitFor()
    await btn('开启通知使用权')
    await page.getByText('监听已连接').waitFor()
    const update = (patch) => page.evaluate((p) => window.setListener(p), patch)
    await update({ phase: 'timeout', stage: 'initial', attempts: 2 })
    await page.getByText('监听连接超时').waitFor()
    await page.getByText('iQOO / vivo').waitFor()
    assert.equal(await page.getByText('等候 QQ 新通知').count(), 0)
    await page.waitForTimeout(250)
    await snap('listener-timeout')
    await btn('应用信息')
    assert(await page.evaluate(() => window.appInfoOpened))
    await btn('修复监听')
    await page.getByText('正在修复监听').waitFor()
    assert.equal(await page.getByRole('button', { name: '修复监听' }).count(), 0)
    await update({ phase: 'timeout', stage: 'bound', attempts: 2, repair: true })
    await page.getByText('修复后仍未连接').waitFor()
    await page.getByText('已收到绑定请求', { exact: false }).waitFor()
    await update({ phase: 'denied', repair: false })
    await page.getByText('系统拒绝了连接请求').waitFor()
    await update({ phase: 'idle', granted: false })
    await page.getByText('需要通知使用权').waitFor()
    await btn('开启通知使用权')
    await page.getByText('监听已连接').waitFor()
    await page.locator('.chat-list').evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await page.waitForTimeout(220)
    await snap('settings')
    await btn('手动导入')
    await page.locator('.qq textarea').fill('请明天下午三点前提交实验报告')
    await btn('识别任务')
    await btn('核对并加入')
    await btn('确认加入')
    await page.locator('.qq .empty').waitFor()
    await closeToast()
    await api('event', 'POST', { source: '课程群', text: '请明天下午五点填写问卷' })
    await page.evaluate(() => window.dispatchEvent(new Event('taskflow-resume')))
    await btn('已加入')
    await page.locator('.qq article').nth(1).waitFor()
    await snap('qq')
    await dock('全部')
    await page.locator('.task').nth(2).waitFor()
    await page.waitForTimeout(250)
    await snap('list')
    await page.locator('.summary').filter({ hasText: '填写问卷' }).click()
    await page.getByPlaceholder('接下来要做什么？').fill('填写课程问卷')
    await btn('保存任务')
    await page.locator('.summary').filter({ hasText: '填写课程问卷' }).waitFor()
    await closeToast()
    await btn('新任务')
    assert(await page.evaluate(() => window.taskFlowBack()))
    await page.locator('.drawer').waitFor({ state: 'detached' })
    for (const width of [320, 375, 768]) {
      await page.setViewportSize({ width, height: 810 })
      for (const mode of ['看板', '日历', '列表']) {
        await btn(mode)
        assert(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          width + mode,
        )
      }
    }
    await page.reload()
    await dock('全部')
    await page.locator('.summary').filter({ hasText: '填写课程问卷' }).waitFor()
    assert.deepEqual(remote, [])
    assert.deepEqual(errors, [])
    console.log('Packaged mobile interface OK, no external requests')
  } finally {
    await browser.close()
  }
}
try {
  await logic()
  await captureTests()
  if (!process.argv.includes('--core-only')) await ui()
} finally {
  driver.stdin.end()
  db.close()
}
