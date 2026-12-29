import test from 'node:test'
import assert from 'node:assert/strict'
import { settingHint, powerRows } from '../src/device.ts'

test('按品牌优先、制造商其次选择后台设置搜索词，未知设备保留通用入口', () => {
  for (const [brands, term] of [
    ['vivo iQOO', '后台耗电管理'],
    ['Xiaomi Redmi POCO', '应用智能省电'],
    ['HUAWEI Honor', '应用启动管理'],
    ['OPPO OnePlus realme', '允许后台活动'],
    ['Samsung', '休眠应用'],
    ['Google', '应用电池用量'],
  ]) {
    for (const brand of brands.split(' ')) {
      assert(settingHint({ brand, manufacturer: 'Other' }).terms.includes(term))
      assert(settingHint({ brand: 'unknown', manufacturer: brand }).terms.includes(term))
    }
  }
  assert.equal(settingHint({ brand: ' HONOR ', manufacturer: 'Google' }).label, '华为 / 荣耀')
  assert.equal(settingHint({ brand: 'other' }).label, '通用安卓设置')
  assert.equal(settingHint({}).label, '通用安卓设置')
})

test('后台限制、省电和豁免分别显示，缺失数据不推断为关闭', () => {
  assert.deepEqual(
    powerRows({}).map(([, value]) => value),
    Array(3).fill('无法读取'),
  )
  assert.deepEqual(
    powerRows({ restricted: false, powerSave: true, exempt: false }).map(([, value]) => value),
    ['未检测到限制', '已开启', '未豁免'],
  )
  assert.equal(powerRows({ lastDisconnect: 0 }).length, 3)
  assert.equal(powerRows({ lastDisconnect: Date.now() }).length, 4)
})
