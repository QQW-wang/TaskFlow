import assert from 'node:assert/strict'

export async function checkQuick(page) {
  const input = page.locator('.quick input')
  const original = '下周一下午三点半写报告 预计45分钟 提前10分钟提醒'
  await input.fill(original)
  await input.press('Enter')
  const dialog = page.locator('dialog.drawer')
  assert.equal(await dialog.getByLabel('任务标题').inputValue(), '写报告')
  assert.match(await dialog.getByLabel('截止时间').inputValue(), /T15:30$/)
  assert.equal(await dialog.getByLabel('预计时长（分钟）').inputValue(), '45')
  assert.equal(await dialog.getByLabel('提前分钟数').inputValue(), '10')
  await dialog.getByRole('button', { name: '关闭' }).click()
  await dialog.waitFor({ state: 'detached' })
  assert.equal(await input.inputValue(), original)
  assert.equal(await page.locator('.task strong').getByText('写报告').count(), 0)
}
