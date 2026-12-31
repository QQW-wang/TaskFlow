// Run only against a disposable local database.
import { chromium } from 'playwright-core'
import { checkQuick } from './checkQuick.mjs'
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync, existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { seal } from '../src/archive.ts'
mkdirSync('.tmp', { recursive: true })
const python =
  ['.venv/Scripts/python.exe', '../.venv/Scripts/python.exe'].find((p) => existsSync(p)) || 'python'
const run = {
  windowsHide: true,
  env: {
    ...process.env,
    DATABASE_URL: 'sqlite+aiosqlite:///./.tmp/' + randomUUID() + '.sqlite3',
    JWT_SECRET_KEY: randomUUID(),
    TF_MOBILE_PIN: '3'.repeat(64),
    TF_MOBILE_IP: '192.168.1.5',
  },
}
execFileSync(python, ['-m', 'alembic', 'upgrade', 'head'], run)
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const server = spawn(
  python,
  ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '18239'],
  { ...run, stdio: 'inherit' },
)
try {
  const url = 'http://127.0.0.1:18239/app/'
  for (let i = 0; i < 80; i++) {
    if (server.exitCode !== null) throw Error('Test server stopped')
    await new Promise((r) => setTimeout(r, 250))
    if (
      await fetch(url, { signal: AbortSignal.timeout(500) })
        .then((r) => r.ok)
        .catch(() => false)
    )
      break
  }
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const click = (text) => page.getByText(text, { exact: true }).first().click()
  const btn = (name) => page.getByRole('button', { name, exact: true }).first().click()
  const fill = (name, value) => page.getByLabel(name, { exact: true }).first().fill(value)
  const snap = async (file) => {
    await page.screenshot({ path: '.tmp/' + file + '.png' })
  }
  await page.goto(url)
  await snap('login')
  await click('还没有账号？免费注册')
  const id = Date.now()
  await fill('邮箱', 'test' + id + '@example.org')
  await fill('用户名', '体验用户' + id)
  await page.locator('[type=password]').first().fill('practice123')
  await fill('确认密码', 'practice123')
  await btn('注册并登录')
  await btn('跨端同步')
  await btn('生成手机配对码')
  await page.locator('.invite canvas').waitFor()
  assert((await page.locator('.invite code').innerText()).startsWith('tf2|'))
  await btn('撤销手机授权和配对码')
  await page.locator('.invite').waitFor({ state: 'detached' })
  await btn('关闭')
  await click('添加项目')
  await fill('名称', '课程设计')
  await btn('保存项目')
  await page.locator('.banner h1').getByText('课程设计').waitFor()
  await page.locator('nav button').first().click()
  const quick = page.locator('.quick input')
  await checkQuick(page)
  for (const name of ['整理下周的读书清单', '给项目补充 README', '完成登录页适配']) {
    await quick.fill(name)
    await quick.press('Enter')
    await page.locator('.task strong').getByText(name).waitFor()
  }
  await btn('完成整理下周的读书清单')
  await page.locator('.done').waitFor()
  // Simulate a previously deposited phone copy. The real deposit is exercised over JVM HTTPS.
  const pass = randomUUID()
  const encrypted = await seal(
    {
      format: 1,
      created: Date.now(),
      records: [
        { kind: 'project', uid: 'a'.repeat(32), value: { name: '手机项目', color: '#123456' } },
      ],
    },
    pass,
  )
  await page.route('**/api/v1/backups', async (route) => {
    const response = await route.fetch()
    await route.fulfill({
      json: [
        { id: 98765, created: Date.now(), reason: 'phone', tasks: 0 },
        ...(await response.json()),
      ],
    })
  })
  await page.route('**/api/v1/backups/98765', (route) => route.fulfill({ json: { encrypted } }))
  await btn('数据安全中心')
  let restores = 0
  page.on('request', (req) => {
    if (req.url().endsWith('/backups/restore')) restores++
  })
  await btn('解密')
  await fill('备份密码', pass + 'wrong')
  await btn('解密并预览')
  await page.getByText('密码错误或备份损坏，未进行恢复').waitFor()
  await fill('备份密码', pass)
  await btn('解密并预览')
  await page.getByText('1 个项目 · 0 项任务', { exact: false }).waitFor()
  await btn('取消')
  assert.equal(restores, 0)
  const savedFile = page.waitForEvent('download')
  await btn('下载')
  const download = await savedFile
  assert(download.suggestedFilename().endsWith('.tfbackup'))
  assert.equal((await import('node:fs')).readFileSync(await download.path(), 'utf8'), encrypted)
  await btn('立即备份')
  await page.getByText('已创建手动备份').waitFor()
  await btn('预览')
  await page.getByText('3 项任务', { exact: false }).waitFor()
  await page.getByLabel('恢复方式').selectOption('replace')
  await page.getByLabel('确认覆盖项目', { exact: false }).check()
  await page.route(
    '**/api/v1/backups/restore',
    async (route) => {
      const request = route.request()
      assert.match(request.postDataJSON().baseline, /^[a-f0-9]{64}$/)
      const edit = await page.request.post(new URL('/api/v1/projects', request.url()).href, {
        headers: { authorization: request.headers().authorization },
        data: { name: '核对后新增项目', color: '#112233' },
      })
      assert.equal(edit.status(), 201)
      await route.continue()
    },
    { times: 1 },
  )
  await btn('确认恢复')
  await page.getByText('已停止替换', { exact: false }).waitFor()
  assert(await page.getByRole('button', { name: '确认恢复' }).isDisabled())
  await page.getByText('将移除备份外的 1 条本机记录。').waitFor()
  await page.getByLabel('确认覆盖项目', { exact: false }).check()
  await btn('确认恢复')
  await page.getByText('恢复完成，请检查记录和同步设置').waitFor()
  assert.equal(restores, 2)
  await btn('关闭')
  await quick.fill('今天09:00 复习异步编程 预计45分钟 提前10分钟提醒 #学习 !高')
  await quick.press('Enter')
  await page.getByLabel('所属项目').selectOption({ label: '课程设计' })
  await fill('开始时间', '08:00')
  assert.equal(await page.getByLabel('预计时长（分钟）').inputValue(), '45')
  assert.equal(await page.getByLabel('页面内提醒').inputValue(), '10')
  await btn('到期时')
  await btn('逾期 15 分钟')
  await page.getByPlaceholder('输入子任务后按回车').fill('整理笔记')
  await btn('保存任务')
  await page.locator('.task strong').getByText('复习异步编程').waitFor()
  await page.mouse.move(1, 1)
  await page.locator('.toast button').last().click()
  await snap('workspace')
  await page.locator('.plan summary').click()
  await page.getByText('至 08:45').waitFor()
  await fill('复习异步编程 开始时间', '08:30')
  await page.getByText('至 09:15').waitFor()
  await page.getByText('超过截止时间').waitFor()
  await snap('schedule')
  await page.locator('.plan summary').click()
  await click('看板')
  await page.locator('.board .task').first().dragTo(page.locator('.board section').nth(1))
  await page.locator('.in_progress').waitFor()
  await click('日历')
  await page.locator('.calendar').waitFor()
  await click('列表')
  await page.getByLabel('移到回收站', { exact: true }).first().click()
  await page.getByText('已移到回收站', { exact: false }).waitFor()
  await page.locator('.task').nth(3).waitFor({ state: 'detached' })
  await click('撤销')
  await page.getByText('任务已恢复', { exact: false }).waitFor()
  await page.locator('.task').nth(3).waitFor()
  await page.reload()
  await page.locator('.task').nth(3).waitFor()
  await page.setViewportSize({ width: 375, height: 800 })
  await click('我的')
  await page.getByLabel('外观').selectOption('dark')
  await btn('松绿')
  assert.equal(await page.locator('html').getAttribute('data-accent'), 'pine')
  await btn('关闭')
  await page.waitForTimeout(300)
  await snap('mobile')
  for (const width of [320, 375, 768, 1024]) {
    await page.setViewportSize({ width, height: 800 })
    for (const name of ['看板', '四象限', '日历', '周视图', '月视图', '列表']) {
      await click(name)
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        width + name,
      )
    }
  }
  await click('智能收件箱')
  await page.getByPlaceholder('例如 数据库课程群').fill('课程群')
  await page.locator('.qq select').selectOption('smart')
  await click('保存设置')
  await btn('生成安卓配对码')
  await page.locator('.secret canvas, .secret svg').first().waitFor()
  await click('隐藏')
  await btn('生成 Windows 配对码')
  const key = await page.locator('.secret code').innerText()
  await click('隐藏')
  const result = await page.request.post('http://127.0.0.1:18239/api/v1/qq/events', {
    headers: { 'X-TaskFlow-Device': key },
    data: {
      source: '课程群',
      text: '请明天下午3点提交实验报告',
      received_at: new Date().toISOString(),
    },
  })
  assert.equal((await result.json()).result, 'automatic')
  await click('已加入')
  await page.locator('.qq h2').getByText('提交实验报告').waitFor({ timeout: 10000 })
  await click('手动导入')
  await page.locator('.qq textarea').fill('请大家在本周五下午五点前提交数据库课程设计报告')
  await click('识别任务')
  await click('核对并加入')
  await page.waitForTimeout(400)
  assert.equal(await page.locator('.dial').isVisible(), false)
  // The temporary message can expire during Playwright's stability check.
  await page.locator('.toast [aria-label="关闭提示"]').evaluateAll((buttons) => buttons[0]?.click())
  await snap('inbox')
  await click('确认加入')
  await page.locator('.qq .empty').waitFor()
  await click('已加入')
  assert.equal(await page.locator('.qq article').count(), 2)
  await click('统计')
  await page.getByRole('button', { name: '近七天', exact: true }).click()
  await page.getByText('效率复盘').waitFor()
  await btn('专注分钟')
  await page.locator('.bars button').first().click()
  assert.equal(await page.locator('.bars button').first().getAttribute('aria-pressed'), 'true')
  await page.locator('.heat span').first().waitFor()
  await click('专注')
  await page.getByRole('button', { name: /填入计时器/ }).click()
  assert.notEqual(await page.getByLabel('关联任务').inputValue(), '')
  assert(await page.getByRole('button', { name: '开始专注' }).isVisible())
  await click('1 分')
  await click('开始专注')
  await click('暂停')
  await click('重置')
  const attempts = []
  await page.route('**/api/v1/focus', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    attempts.push(route.request().postDataJSON().session_id)
    const response = await route.fetch()
    assert.equal(response.status(), 201)
    if (attempts.length === 1)
      return route.fulfill({ status: 503, json: { detail: '模拟响应丢失' } })
    await route.fulfill({ response })
  })
  await click('开始专注')
  await page.getByRole('button', { name: '重试保存' }).waitFor({ timeout: 70000 })
  await page.reload()
  await click('专注')
  const retried = page.waitForResponse(
    (r) => r.url().endsWith('/focus') && r.request().method() === 'POST',
  )
  await btn('重试保存')
  assert.equal((await retried).status(), 201)
  await page.getByRole('button', { name: '开始专注' }).waitFor()
  await page.getByText('今天已专注 1 分钟').waitFor()
  assert.match(attempts[0], /^[0-9a-f]{32}$/)
  assert.deepEqual(attempts, [attempts[0], attempts[0]])
  assert.equal(await page.getByRole('button', { name: '重试保存' }).count(), 0)
  const lateTask = await page.request.post('http://127.0.0.1:18239/api/v1/tasks', {
    headers: { authorization: (await retried).request().headers().authorization },
    data: {
      title: '电脑补提醒样例',
      due_date: new Date(Date.now() - 20 * 60000).toISOString(),
      reminder_minutes: 0,
      schedule: { start: null, minutes: 25, alerts: [-15] },
    },
  })
  assert.equal(lateTask.status(), 201)
  await page.reload()
  await page.locator('.toast').filter({ hasText: '逾期提醒 · 电脑补提醒样例' }).waitFor()
  await page.reload()
  await page.locator('.account').waitFor()
  assert.equal(await page.locator('.toast').filter({ hasText: '电脑补提醒样例' }).count(), 0)
  await page.locator('.account').click()
  await btn('退出登录')
  await btn('还没有账号？免费注册')
  assert.deepEqual(errors, [])
  console.log('Smoke OK')
} finally {
  server.kill()
  await browser.close()
}
