// Run from the repository root after android/build.py --mobile. No server or phone needed.
import { spawn, execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve, delimiter } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { checkQuick } from './checkQuick.mjs'
import { unseal } from '../src/archive.ts'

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
    'Backup',
    'PortableBackup',
    'SyncPeer',
    'UpgradeReview',
  ].map((name) => 'android/mobile/src/' + name + '.java'),
  'android/mobile/test/Driver.java',
  'android/mobile/test/ListenerLinkTest.java',
  'android/mobile/test/UpgradeReviewTest.java',
])
execFileSync(jdk('java'), ['-ea', '-cp', tmp, 'local.taskflow.mobile.ListenerLinkTest'], {
  stdio: 'inherit',
})
const manifest = readFileSync('android/mobile/AndroidManifest.xml', 'utf8')
const version = manifest.match(/android:versionName="([\d.]+)"/)[1]
execFileSync(
  jdk('java'),
  [
    '-ea',
    '-cp',
    tmp,
    'local.taskflow.mobile.UpgradeReviewTest',
    resolve(`dist/TaskFlow-Mobile-${version}.apk`),
  ],
  { stdio: 'inherit' },
)
execFileSync(
  jdk('jar'),
  ['xf', resolve(`dist/TaskFlow-Mobile-${version}.apk`), 'assets/mobile.html'],
  {
    cwd: tmp,
  },
)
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
  const password = '虚构🌙' + crypto.randomUUID()
  assert((await request('seal', 'POST', { password })).error)
  const last = Date.parse('2027-01-02T15:50:00Z')
  assert.equal(await api('due', 'POST', { last, now: last + 1 }), false)
  assert.equal(await api('due', 'POST', { last, now: last + 600000 }), true)
  for (const [failures, minutes] of [0, 1, 2, 4, 8, 15, 15].entries())
    assert.equal(await api('retry', 'POST', { failures }), minutes * 60000)
  const parse = (text) => api('parse', 'POST', { text, received: '2026-12-31T10:31:00Z' })
  assert.equal((await parse('请二十五分钟后参加会议')).due_date, '2026-12-31T10:56:00Z')
  const relative = await parse('请半小时后提交作业')
  assert.equal(relative.category, '作业')
  assert.equal(relative.clear, false)
  assert.equal(relative.due_date, '2026-12-31T11:01:00Z')
  assert.equal((await parse('请明天30分钟后开会')).due_date, null)
  assert.equal((await parse('请大家明天下午三点半前提交实验报告')).due_date, '2027-01-01T07:30:00Z')
  assert.equal((await parse('请下周一上午10:20开会')).planned_date, '2027-01-04')
  assert.equal((await parse('请每周一上午10:20开会')).repeat_rule, 'weekly')
  assert.equal((await parse('请每天上午九点打卡')).planned_date, '2027-01-01')
  assert.equal((await parse('请两天后提交材料')).planned_date, '2027-01-02')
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
  const beforeInspect = db.prepare('SELECT * FROM sync_map').all()
  const pending = await api('pending')
  assert.equal(pending.added, 2)
  assert.equal(pending.task, 1)
  assert.equal(pending.project, 1)
  assert.deepEqual(db.prepare('SELECT * FROM sync_map').all(), beforeInspect)
  for (const status of ['done', 'in_progress', 'done']) await api(task, 'PATCH', { status })
  const [next, prev] = await api('/tasks')
  assert.equal((await api('/tasks')).length, 2)
  assert.equal(next.planned_date, '2028-02-29')
  assert.equal(next.subtasks[0].done, false)
  assert.equal(prev.previous_status, 'in_progress')
  assert.equal(prev.subtasks[0].done, true)
  const file = await api('seal', 'POST', { password })
  assert(!file.includes('复习'))
  await assert.rejects(unseal(file, password + 'x'))
  const opened = await unseal(file, password)
  assert.deepEqual(opened.records, (await api('/backups/current')).records)
  const upgradePoint = await api('upgradePoint', 'POST')
  assert.deepEqual((await api('/backups/' + upgradePoint)).records, opened.records)
  assert((await request(task, 'PATCH', { title: '  ' })).error)
  for (let i = 0; i < 9; i++) await api('/backups/save', 'POST')
  const saved = await api('/backups')
  assert.equal(saved.filter((p) => p.reason === 'manual').length, 7)
  db.prepare("UPDATE backup_parts SET body='bad' WHERE backup=?").run(saved[0].id)
  assert((await request('/backups/' + saved[0].id)).error)
  await api('/backups/save?daily=true', 'POST')
  db.exec("UPDATE backups SET created=1 WHERE reason='daily'")
  await api('/backups/save?daily=true', 'POST')
  assert.equal((await api('/backups')).filter((p) => p.reason === 'daily').length, 1)
  await api(task, 'DELETE')
  await api('/projects/' + project.id, 'DELETE')
  await api(task + '/restore', 'POST')
  for (const row of await api('/tasks')) {
    assert.equal(row.project_id, null)
    assert.equal(row.deleted_at, null)
    await api('/tasks/' + row.id, 'DELETE')
    await api('/tasks/' + row.id + '/purge', 'DELETE')
  }
  const session = { minutes: 15, task_id: null, session_id: 'b'.repeat(32) }
  const savedFocus = await api('/focus', 'POST', session)
  assert.deepEqual(await api('/focus', 'POST', session), savedFocus)
  assert((await request('/focus', 'POST', { ...session, minutes: 10 })).error)
  assert.equal((await api('/focus')).length, 1)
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
  const multi = '请明天14:00提交海报；请后天15:00参加会议'
  assert.equal(await event(multi), 'pending')
  assert.equal(await event(multi), 'duplicate')
  assert.equal((await api('/qq/inbox')).filter((r) => r.split).length, 2)
  assert.equal(await event(multi + '；验证码'), 'filtered')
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
  for (const [attempts, delay] of [60000, 300000, 900000, 0, 0].entries())
    assert.equal(await api('alarmRetry', 'POST', { attempts }), delay)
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
  const r = await api('/tasks', 'POST', {
    title: '多次提醒',
    due_date: deadline,
    reminder_minutes: 30,
    repeat_rule: 'daily',
    schedule: { start: null, minutes: 25, alerts: [10, 0, -15] },
  })
  const stamp = trigger - 1200000
  const action = (stamp, complete) =>
    api('notification', 'POST', { id: r.id, stamp, now: stamp, complete })
  assert.deepEqual(await alarms(stamp), { next: trigger, count: 1 })
  assert.equal(await action(stamp, false), true)
  assert.equal(await action(stamp, true), false)
  assert.deepEqual(await alarms(stamp + 1), { next: stamp + 600000, count: 0 })
  assert.equal((await alarms(stamp + 600000)).count, 1)
  assert.equal((await alarms(trigger + 600000)).count, 1)
  assert.equal((await alarms(trigger + 600001)).count, 0)
  assert.equal((await alarms(trigger + 1500000)).count, 1)
  assert.equal(await action(stamp, true), false)
  assert.equal(await action(trigger + 1500000, true), true)
  assert.equal(await action(trigger + 1500000, true), false)
  const upcoming = (await api('/tasks')).filter(
    (t) => t.title === '多次提醒' && t.status === 'todo',
  )
  assert.equal(upcoming.length, 1)
  assert.deepEqual(upcoming[0].schedule, r.schedule)
  assert(!JSON.stringify(await api('/backups/current')).includes('reminded_at'))
  const overdue = await api('/tasks', 'POST', {
    title: '追踪提醒',
    reminder_minutes: 0,
    due_date: deadline,
  })
  const follow = (minutes) =>
    api('alarms', 'POST', { now: Date.parse(deadline) + minutes * 60000, interval: 15 })
  assert.equal((await follow(0)).next, Date.parse(deadline) + 900000)
  assert.equal((await follow(31)).count, 1)
  assert.equal((await follow(31)).count, 0)
  assert.equal((await follow(45)).count, 1)
  assert.equal((await follow(61)).count, 0)
  await api('/tasks/' + overdue.id, 'DELETE')
  console.log('Mobile Java + SQLite OK')
  await api('/qq/settings', 'PUT', { sources: ['样例群'], mode: 'smart' })
  assert.equal(await event('请半小时后提交作业', '样例群'), 'pending')
  const [suggestion] = await api('/qq/inbox')
  await api('/qq/inbox/' + suggestion.id, 'POST', {
    action: 'accept',
    title: '提交作业',
    priority: 'medium',
    planned_date: '2028-01-01',
    due_date: deadline,
    reminder_minutes: 25,
  })
  const [accepted] = await api('/tasks')
  assert.deepEqual(accepted.tags, ['QQ', '作业'])
  assert.equal(accepted.planned_date, '2028-01-01')
  assert.equal(accepted.reminder_minutes, 25)
  assert((await request('/tasks/' + accepted.id, 'PATCH', { reminder_minutes: 10081 })).error)
  console.log('QQ review, independent plan and reminder OK')
  return opened
}
async function reinstall(archive) {
  // Simulate a new installation using only this test's in-memory SQLite connection.
  db.exec(
    'DELETE FROM entries; DELETE FROM sync_map; DELETE FROM backup_parts; DELETE FROM backups; DELETE FROM qq_seen',
  )
  const restore = () => api('/backups/restore', 'POST', { archive, mode: 'merge' })
  assert.equal((await restore()).changed, archive.records.length)
  assert.equal((await restore()).changed, 0)
  const tasks = await api('/tasks')
  const [project] = await api('/projects')
  assert.equal(tasks.length, 2)
  assert(tasks.every((t) => t.project_id === project.id))
  assert.equal(tasks.filter((t) => t.status === 'done').length, 1)
  assert.equal((await api('/qq/settings')).sources.length, 0)
  console.log('Portable backup and clean-install recovery OK')
}
async function captureTests() {
  // Upgrade existing v1 and v2 databases without rewriting local entries.
  const before = db.prepare('SELECT * FROM entries ORDER BY id').all()
  assert(before.length > 0)
  db.exec('DROP TABLE qq_seen; DROP TABLE sync_map; DROP TABLE backup_parts; DROP TABLE backups')
  await api('upgrade')
  assert.deepEqual(db.prepare('SELECT * FROM entries ORDER BY id').all(), before)
  db.exec("INSERT INTO qq_seen(digest, last_ms) VALUES ('synthetic', 100)")
  db.exec('DROP TABLE sync_map; DROP TABLE backup_parts; DROP TABLE backups')
  await api('upgrade', 'POST', { from: 2 })
  assert.equal(db.prepare('SELECT last_ms FROM qq_seen').get().last_ms, 100)
  await api('/backups/current')
  const mapping = db.prepare('SELECT * FROM sync_map').all()
  assert(mapping.length > 0)
  db.exec('DROP TABLE backup_parts; DROP TABLE backups')
  await api('upgrade', 'POST', { from: 3 })
  const history = await api('/backups/save', 'POST')
  db.exec('DROP INDEX visible_entries')
  await api('upgrade', 'POST', { from: 4 })
  assert.equal((await api('/backups'))[0].id, history.id)
  const plan = db
    .prepare(
      "EXPLAIN QUERY PLAN SELECT id,body FROM entries WHERE kind=? AND state!='ignored' ORDER BY id DESC",
    )
    .all('task')
  assert(plan.some((r) => r.detail.includes('visible_entries')))
  assert.deepEqual(db.prepare('SELECT * FROM sync_map').all(), mapping)
  assert.deepEqual(db.prepare('SELECT * FROM entries ORDER BY id').all(), before)
  db.exec('DELETE FROM entries; DELETE FROM qq_seen')
  const names = ['课程群', '项目群', '小王']
  const config = { sources: [...names, '课程群'], mode: 'smart', keywords: ['排练'] }
  assert.deepEqual((await api('/qq/settings', 'PUT', config)).sources, names)
  const capture = (data) => api('capture', 'POST', data)
  const base = Date.now() + 10
  const body = '请明天下午三点提交周报'
  const probe = (ms, data = {}) => api('probe', 'POST', { now: base + ms, ...data })
  assert.equal(await probe(0), null)
  assert.equal((await probe(0, { start: true })).seconds, 300)
  for (const title of ['课程群2', 'XX课程群', 'QQ', '']) {
    await capture({ title, body, now: base })
  }
  assert.equal((await probe(0)).callbacks, 0)
  await capture({ title: '课程群', now: base })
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
  const counted = await probe(1000, { lost: true })
  assert.deepEqual(counted, {
    seconds: 299, callbacks: 121, empty: 1, automatic: 120,
    pending: 0, duplicates: 0, ignored: 0, disconnects: 1,
  })
  assert(!JSON.stringify(counted).includes('课程群'))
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
  const mixed = await probe(2000)
  assert(mixed.pending > 0 && mixed.duplicates > 0 && mixed.ignored > 0)
  await capture({ title: '课程群', now: base + 300000 })
  assert.equal((await probe(300000)).callbacks, mixed.callbacks)
  assert.equal((await probe(300000)).seconds, 0)
  assert.equal(await probe(600000), null)
  await probe(0, { start: true })
  await capture({ title: '课程群', posted: base + 1, restart: true })
  assert.equal((await probe(2)).callbacks, 0)
  assert.equal(await probe(3, { granted: false }), null)
  assert.equal(await probe(4), null)
  await probe(5, { start: true })
  assert.equal(await probe(6, { start: false }), null)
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
      const state = {
        granted: false,
        phase: 'idle',
        stage: 'initial',
        android: '13',
        brand: 'iQOO',
      }
      window.setListener = (patch) => {
        Object.assign(state, patch)
        window.dispatchEvent(new Event('taskflow-resume'))
      }
      const backup = { busy: false, selected: false, folder: false, pc: false }
      window.TaskFlowMobile = {
        backupStatus: () => JSON.stringify(backup),
        backupCommand: (action, raw) => {
          if (action === 'check') {
            window.checked = true
            return
          }
          if (action === 'enable') {
            const config = JSON.parse(raw)
            Object.assign(backup, { folder: config.folder, pc: config.pc, savedFolder: Date.now() })
          }
          if (action === 'stop')
            Object.assign(backup, { folder: false, pc: false, selected: false })
        },
        backupFile: (kind, text) => {
          if (kind === 'tree') Object.assign(backup, { selected: true, directory: '测试目录' })
          if (kind === 'apk') return window.taskFlowFile('安装包签名不同，已停止更新', '')
          if (kind === 'tfbackup') window.testFile = text
          window.taskFlowFile('', kind === 'read' ? window.testFile : '')
        },
        syncStatus: () => JSON.stringify(sync),
        syncCommand: (action, input) => {
          if (action === 'probe') {
            sync.connection = {
              version: '3.7.0',
              checked: Date.now(),
              schedule: true,
              backup: true,
              retryChoices: true,
            }
            return
          }
          delete sync.connection
          delete sync.pending
          if (action === 'inspect') {
            sync.pending = {
              added: 3,
              edited: 1,
              removed: 1,
              task: 4,
              project: 1,
              focus: 0,
              trash: 1,
              checked: Date.now(),
            }
          }
          if (action === 'pair') Object.assign(sync, { paired: true, account: '同步测试' })
          if (action === 'run') {
            if (!sync.last) Object.assign(sync, { last: Date.now(), revision: 1 })
            else if (JSON.parse(input).test === 'pc' && JSON.parse(input).removed === 'phone') {
              sync.conflicts[1].ticket = 'changed'
              sync.conflicts[1].phone.title = '本机再次编辑'
            } else
              sync.conflicts =
                JSON.parse(input).test === 'pc' && JSON.parse(input).changed === 'phone'
                  ? []
                  : [
                      {
                        ticket: 'test',
                        ordinary: true,
                        kind: 'task',
                        phone: { title: '手机版本' },
                        pc: { title: '电脑版本' },
                      },
                      {
                        ticket: 'removed',
                        kind: 'task',
                        phone: { title: '保留任务' },
                        pc: null,
                        ordinary: false,
                      },
                    ]
          }
          if (action === 'forget') Object.assign(sync, { paired: false, auto: false })
          if (action === 'auto') sync.auto = input === 'on'
        },
        request: window.nativeCall,
        overdueInterval: () => 0,
        setOverdueInterval: (value) => {
          window.overdue = value
        },
        remindersEnabled: () => false,
        manageReminders: () => {},
        listenerStatus: () => JSON.stringify(state),
        listenerDiagnostic: (enable) => {
          if (enable) state.probe = {
            seconds: 300, callbacks: 0, empty: 0, pending: 0, automatic: 0, duplicates: 0, ignored: 0, disconnects: 0,
          }
          else delete state.probe
          return JSON.stringify(state)
        },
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
    await btn('从备份恢复')
    await page.getByText('选择以前导出的', { exact: false }).waitFor()
    assert(await page.evaluate(() => window.checked))
    await btn('关闭')
    await btn('关闭恢复引导')
    await dock('我的')
    await page.getByLabel('逾期追加提醒').selectOption('30')
    assert.equal(await page.evaluate(() => window.overdue), 30)
    await page.locator('dialog').getByText('跨端同步').click()
    await btn('查看本机待同步变更')
    await page.getByText('本机待同步 5 条').waitFor()
    await page.getByText('1 项任务在回收站', { exact: false }).waitFor()
    await page.getByLabel('电脑配对码').fill('synthetic')
    await btn('配对电脑')
    await btn('检查电脑连接')
    await page.getByText('电脑已响应 · 3.7.0').waitFor()
    assert.doesNotMatch(await page.locator('.link-state').innerText(), /上次同步/)
    await btn('确认合并并同步')
    await page.getByRole('checkbox').check()
    await btn('立即同步')
    await btn('普通修改选手机（1）')
    await btn('重置选择')
    assert(await page.getByRole('button', { name: '确认选择并同步' }).isDisabled())
    await btn('普通修改选电脑（1）')
    assert(await page.getByRole('button', { name: '确认选择并同步' }).isDisabled())
    await page
      .locator('.decision')
      .filter({ hasText: '永久删除' })
      .getByText('保留手机版本')
      .click()
    await btn('确认选择并同步')
    await page.getByText('冲突已更新', { exact: false }).waitFor()
    await page.getByLabel('只看未选项', { exact: false }).check()
    assert.equal(await page.locator('.decision').count(), 1)
    await page
      .locator('.decision')
      .filter({ hasText: '本机再次编辑' })
      .getByText('保留手机版本')
      .click()
    await btn('确认选择并同步')
    await page.getByRole('button', { name: '立即同步' }).waitFor()
    await btn('断开连接并保留本机数据')
    await page.getByLabel('电脑配对码').waitFor()
    await snap('sync')
    await btn('关闭')
    await closeToast()
    await checkQuick(page)
    for (const title of ['练习甲', '练习乙']) {
      await page.locator('.quick input').fill(title)
      await page.locator('.quick input').press('Enter')
      await page.locator('.task strong').getByText(title).waitFor()
      await closeToast()
    }
    await page.locator('.plan summary').click()
    await btn('生成排程预览')
    // Late in the day, moving today's tasks to tomorrow requires explicit selection.
    for (const name of ['练习甲', '练习乙'])
      await page.locator('.assistant .pick').filter({ hasText: name }).locator('input').check()
    await page.getByRole('button', { name: /确认安排 2 项/ }).click()
    await page.getByText('已安排 2 项任务').waitFor()
    await btn('撤销')
    await page.getByText('已撤销本批排程').waitFor()
    await closeToast()
    await page.locator('.plan summary').click()
    await dock('我的')
    await btn('番茄专注')
    await btn('填入计时器 · 25 分钟')
    assert.match(await page.getByLabel('关联任务').locator('option:checked').innerText(), /练习/)
    assert(await page.getByRole('button', { name: '开始专注' }).isVisible())
    await closeToast()
    await dock('今天')
    await page.locator('.quick input').fill('离线阅读')
    await page.locator('.quick input').press('Enter')
    await page.locator('.task strong').getByText('离线阅读').waitFor()
    await page.locator('.summary').filter({ hasText: '离线阅读' }).click()
    await page.getByLabel('开始时间', { exact: true }).fill('09:15')
    await page.getByLabel('预计时长（分钟）').fill('35')
    await btn('保存任务')
    await closeToast()
    await page.locator('.plan summary').click()
    await page.getByText('至 09:50').waitFor()
    await btn('生成排程预览')
    await page.locator('.assistant .day').first().waitFor()
    await snap('planner')
    await page.locator('.assistant').getByRole('button', { name: '取消' }).click()
    await page.locator('.plan summary').click()
    await dock('我的')
    await page.locator('dialog').getByText('数据安全中心').click()
    await btn('立即备份')
    await page.getByText('已创建手动备份').waitFor()
    await snap('safety')
    await btn('自动备份')
    await btn('选择备份目录')
    await page.getByText('已选目录 · 测试目录').waitFor()
    await page.getByLabel('自动备份密码').fill('temporary-pass')
    await page.getByLabel('再次输入密码').fill('temporary-wrong')
    await btn('开启并立即备份')
    await page.getByText('两次密码不一致').waitFor()
    await page.getByLabel('再次输入密码').fill('temporary-pass')
    await snap('backup-setup')
    await btn('开启并立即备份')
    await page.getByText('自动备份已开启').waitFor()
    await snap('backup-active')
    await btn('关闭并移除本机授权')
    await page.getByText('选择备份目录').waitFor()
    await btn('设备诊断')
    await page.getByText('核对新旧版本和 SHA-256', { exact: false }).waitFor()
    await btn('选择新版安装包')
    await page.getByText('安装包签名不同，已停止更新').waitFor()
    await page.getByText('系统后台限制').waitFor()
    await btn('备份与恢复')
    await btn('加密导出')
    const pass = await page.evaluate(() => crypto.randomUUID())
    await page.getByLabel('备份密码').fill(pass)
    await page.getByLabel('确认密码').fill(pass)
    await btn('确认导出')
    await page.getByText('加密备份已导出', { exact: false }).waitFor()
    const beforeCancel = (await api('/backups/current')).records
    const pointsBeforeCancel = await api('/backups')
    await btn('导入备份')
    await page.getByLabel('备份密码').fill(pass + 'wrong')
    await btn('解密并预览')
    await page.getByText('密码错误或备份损坏，未进行恢复').waitFor()
    await page.getByLabel('备份密码').fill(pass)
    await btn('解密并预览')
    await page.getByText('保留本机差异', { exact: false }).waitFor()
    await page.locator('.safety').getByRole('button', { name: '取消' }).click()
    assert.deepEqual((await api('/backups/current')).records, beforeCancel)
    assert.deepEqual(await api('/backups'), pointsBeforeCancel)
    await btn('导入备份')
    await page.getByLabel('备份密码').fill(pass)
    await btn('解密并预览')
    await page.getByText('保留本机差异', { exact: false }).waitFor()
    await page.getByLabel('恢复方式').selectOption('replace')
    await page.getByLabel('确认覆盖项目', { exact: false }).check()
    await page.evaluate(() => {
      const call = window.TaskFlowMobile.request
      window.TaskFlowMobile.request = async (path, method, data) => {
        if (path === '/backups/restore') {
          window.TaskFlowMobile.request = call
          await call('/focus', 'POST', JSON.stringify({ minutes: 20, task_id: null }))
        }
        return call(path, method, data)
      }
    })
    await btn('确认恢复')
    await page.getByText('已停止替换', { exact: false }).waitFor()
    assert(await page.getByRole('button', { name: '确认恢复' }).isDisabled())
    assert.equal((await api('/focus')).length, 1)
    await page.getByLabel('确认覆盖项目', { exact: false }).check()
    await btn('确认恢复')
    await page.getByText('恢复完成，请检查记录和同步设置').waitFor()
    assert.equal((await api('/focus')).length, 0)
    await btn('导入备份')
    await page.getByLabel('备份密码').fill(pass)
    await btn('解密并预览')
    await page.getByText('保留本机差异', { exact: false }).waitFor()
    await btn('确认恢复')
    await page.getByText('没有需要补回的记录').waitFor()
    await btn('关闭')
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
    await page.locator('.listener summary').click()
    await page.getByText('系统省电模式 · 无法读取').waitFor()
    await page.locator('.listener summary').click()
    const update = (patch) => page.evaluate((p) => window.setListener(p), patch)
    await btn('开始 5 分钟诊断')
    await page.getByText('暂未匹配。', { exact: false }).waitFor()
    await update({ probe: { seconds: 250, callbacks: 2, empty: 1, pending: 1, automatic: 0, duplicates: 0, ignored: 0, disconnects: 0 } })
    await page.getByText('匹配通知 2 次', { exact: false }).waitFor()
    await page.getByText('请检查 QQ 通知是否允许显示消息正文。').waitFor()
    await btn('停止并清除统计')
    await page.getByRole('button', { name: '开始 5 分钟诊断' }).waitFor()
    await update({ phase: 'timeout', stage: 'initial', attempts: 2 })
    await page.getByText('监听连接超时').waitFor()
    await page.getByText('iQOO / vivo').waitFor()
    assert.equal(await page.getByText('等候 QQ 新通知').count(), 0)
    await page.waitForTimeout(250)
    await snap('listener-timeout')
    await update({ brand: 'Redmi', restricted: true, exempt: false, powerSave: true })
    await page.getByText('小米 / Redmi / POCO').waitFor()
    await page.getByText('系统省电模式 · 已开启').waitFor()
    await page.getByText('电池优化豁免 · 未豁免').waitFor()
    await update({ brand: 'other', restricted: false, lastDisconnect: Date.now() })
    await page.getByText('通用安卓设置').waitFor()
    await page.getByText('监听最近断开', { exact: false }).waitFor()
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
      for (const mode of ['看板', '四象限', '日历', '周视图', '月视图', '列表']) {
        await btn(mode)
        if (mode === '周视图') assert.equal(await page.locator('.daypick').count(), 7)
        if (mode === '月视图') assert.equal(await page.locator('.daypick').count(), 42)
        if (mode === '四象限') assert.equal(await page.locator('.quadrants article').count(), 4)
        assert(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          width + mode,
        )
      }
    }
    await page.reload()
    await dock('全部')
    await page.locator('.summary').filter({ hasText: '填写课程问卷' }).waitFor()
    await api('/tasks', 'POST', {
      title: '手机补提醒样例',
      due_date: new Date(Date.now() - 20 * 60000).toISOString(),
      reminder_minutes: 0,
      schedule: { start: null, minutes: 25, alerts: [-15] },
    })
    await page.reload()
    await page.locator('.toast').filter({ hasText: '逾期提醒 · 手机补提醒样例' }).waitFor()
    await closeToast()
    await page.reload()
    await dock('全部')
    await page.locator('.summary').filter({ hasText: '手机补提醒样例' }).waitFor()
    assert.equal(await page.locator('.toast').filter({ hasText: '手机补提醒样例' }).count(), 0)
    assert.deepEqual(remote, [])
    assert.deepEqual(errors, [])
    console.log('Packaged mobile interface OK, no external requests')
  } finally {
    await browser.close()
  }
}
try {
  const archive = await logic()
  await captureTests()
  await reinstall(archive)
  if (!process.argv.includes('--core-only')) await ui()
} finally {
  driver.stdin.end()
  db.close()
}
