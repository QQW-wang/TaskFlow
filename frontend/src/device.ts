export type Device = {
  brand?: string
  manufacturer?: string
  restricted?: boolean
  powerSave?: boolean
  exempt?: boolean
  lastDisconnect?: number
}

const hints: [string[], string, string][] = [
  [['vivo', 'iqoo'], 'iQOO / vivo', '自启动、后台耗电管理'],
  [['xiaomi', 'redmi', 'poco'], '小米 / Redmi / POCO', '后台自启动、应用智能省电'],
  [['huawei', 'honor'], '华为 / 荣耀', '应用启动管理、允许后台活动'],
  [['oppo', 'oneplus', 'realme'], 'OPPO / 一加 / realme', '自启动、允许后台活动'],
  [['samsung'], '三星', '后台使用限制、休眠应用'],
  [['google'], 'Google', '应用电池用量、允许后台使用'],
]

export function settingHint(device: Device) {
  for (const name of [device.brand, device.manufacturer]) {
    const match = hints.find(([names]) => names.includes(name?.trim().toLowerCase() || ''))
    if (match) return { label: match[1], terms: match[2] }
  }
  return { label: '通用安卓设置', terms: '电池、后台运行、自启动' }
}

export function powerRows(s: Device): [string, string][] {
  const show = (value: boolean | undefined, yes: string, no: string) =>
    typeof value !== 'boolean' ? '无法读取' : value ? yes : no
  const rows: [string, string][] = [
    ['系统后台限制', show(s.restricted, '已限制', '未检测到限制')],
    ['系统省电模式', show(s.powerSave, '已开启', '未开启')],
    ['电池优化豁免', show(s.exempt, '已豁免', '未豁免')],
  ]
  if (s.lastDisconnect) rows.push(['监听最近断开', new Date(s.lastDisconnect).toLocaleString()])
  return rows
}
