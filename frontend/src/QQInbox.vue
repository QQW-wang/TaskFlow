<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import ListenerPanel from './ListenerPanel.vue'
import QrcodeVue from 'qrcode.vue'
import {
  MessagesSquare,
  Monitor,
  Smartphone,
  ShieldCheck,
  Clipboard,
  Check,
  X,
  Settings2,
} from '@lucide/vue'
import { api, levels, local, mobile, type Task, type Level } from './data'

type Kind = 'windows' | 'android'
type Settings = {
  sources: string[]
  keywords?: string[]
  mode: 'review' | 'smart'
  mobile: boolean
  devices: Partial<Record<Kind, { expires: number; seen: number | null }>>
}
type Item = {
  category?: string
  clear?: boolean
  split?: boolean
  repeat_rule?: string | null
  id: number
  title: string
  source: string
  state: 'pending' | 'accepted' | 'automatic'
  priority: Level
  received_at: string
  planned_date: string | null
  due_date: string | null
  task_id: number | null
}
const props = defineProps<{ version: string; tasks: Task[] }>()
const emit = defineEmits<{ refresh: []; notify: [string]; edit: [Task] }>()
const settings = ref<Settings>(),
  sources = ref(''),
  mode = ref('review'),
  items = ref<Item[]>([])
const chats = ref<string[]>([]),
  keywords = ref('')
const words = computed(() => [
  ...new Set(
    keywords.value
      .split(/[\n,，、;；]/)
      .map((x) => x.trim())
      .filter(Boolean),
  ),
])
function collectNames() {
  const typed = sources.value
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean)
  return [...new Set([...chats.value, ...typed])]
}
function addChats() {
  error.value = ''
  const list = collectNames()
  if (list.length > 50 || list.some((name) => name.length > 100)) {
    error.value = '最多 50 个聊天，每个标题最多 100 个字符'
    return false
  }
  if (list.length === chats.value.length && sources.value.trim()) emit('notify', '聊天已在名单中')
  chats.value = list
  sources.value = ''
  return true
}
const tab = ref('待确认'),
  busy = ref(false),
  error = ref(''),
  code = ref(''),
  device = ref<Kind>('windows')
const title = ref(''),
  due = ref(''),
  planned = ref(''),
  reminder = ref<number | null>(null),
  priority = ref<Level>('medium'),
  editing = ref<Item>()
const raw = ref(''),
  origin = ref('手动导入')
const pending = computed(() => items.value.filter((x) => x.state === 'pending'))
const records = computed(() =>
  tab.value === '待确认' ? pending.value : items.value.filter((x) => x.state !== 'pending'),
)
const devices = [
  { id: 'windows', name: 'Windows 助手', icon: Monitor },
  { id: 'android', name: '安卓助手', icon: Smartphone },
] as const
const changes = computed(
  () =>
    (mobile
      ? sources.value.trim() !== '' ||
        chats.value.join('\n') !== settings.value?.sources.join('\n') ||
        words.value.join('\n') !== (settings.value?.keywords || []).join('\n')
      : sources.value.trim() !== settings.value?.sources.join('\n')) ||
    mode.value !== settings.value?.mode,
)
let timer: number,
  sequence = 0
function reset(data: Settings) {
  settings.value = data
  if (mobile) {
    chats.value = [...data.sources]
    sources.value = ''
    keywords.value = (data.keywords || []).join('，')
  } else sources.value = data.sources.join('\n')
  mode.value = data.mode
}
async function load() {
  const seq = ++sequence
  try {
    const data = await api<Item[]>('/qq/inbox')
    if (seq === sequence) items.value = data
  } catch (e) {
    error.value = (e as Error).message
  }
}
async function run(fn: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await fn()
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
function save() {
  run(async () => {
    if (mobile && !addChats()) return
    reset(
      await api<Settings>('/qq/settings', 'PUT', {
        mode: mode.value,
        ...(mobile ? { keywords: words.value } : {}),
        sources: mobile
          ? chats.value
          : sources.value
              .split('\n')
              .map((n) => n.trim())
              .filter(Boolean),
      }),
    )
    code.value = ''
    emit('notify', '设置已保存')
  })
}
function link(kind: Kind, remove = false) {
  run(async () => {
    code.value = ''
    device.value = kind
    const path = '/qq/pair?kind=' + kind
    if (remove) await api(path, 'DELETE')
    else code.value = (await api<{ token: string }>(path, 'POST')).token
    settings.value = await api<Settings>('/qq/settings')
  })
}
const repeat = ref<string | null>(null)
function change(row: Item) {
  return /取消|延期|改到|改为|推迟|改期|作废|撤回/.test(row.title)
}
function nearby(row: Item) {
  return items.value
    .filter(
      (item) =>
        item.source === row.source &&
        item.id < row.id &&
        Date.parse(row.received_at) >= Date.parse(item.received_at) &&
        Date.parse(row.received_at) - Date.parse(item.received_at) <= 600000,
    )
    .slice(0, 2)
}
function related(row: Item) {
  return props.tasks
    .filter(
      (t) =>
        !t.deleted_at &&
        t.status !== 'done' &&
        t.title.length >= 2 &&
        (row.title.includes(t.title) || (row.title.length >= 4 && t.title.includes(row.title))),
    )
    .slice(0, 3)
}
function start(row: Item) {
  repeat.value = row.repeat_rule ?? null
  editing.value = row
  title.value = row.title
  priority.value = row.priority
  reminder.value = null
  planned.value = row.planned_date ?? ''
  due.value = row.due_date ? local(row.due_date) : ''
}
function decide(row: Item, accept: boolean) {
  run(async () => {
    const body = accept
      ? {
          action: 'accept',
          title: title.value.trim(),
          priority: priority.value,
          repeat_rule: repeat.value,
          reminder_minutes: due.value ? reminder.value : null,
          planned_date: planned.value || null,
          due_date: due.value ? new Date(due.value).toISOString() : null,
        }
      : { action: 'ignore' }
    await api('/qq/inbox/' + row.id, 'POST', body)
    editing.value = undefined
    await load()
    emit('refresh')
    emit('notify', accept ? '已加入任务' : '已忽略')
  })
}
function submit() {
  run(async () => {
    const result = await api<{ result: string }>('/qq/manual', 'POST', {
      text: raw.value,
      source: origin.value.trim(),
      received_at: new Date().toISOString(),
    })
    if (result.result === 'filtered') {
      error.value = '未识别到任务请求，或消息包含敏感信息'
      return
    }
    if (result.result === 'duplicate') {
      error.value = '今天已处理这条消息'
      return
    }
    raw.value = ''
    tab.value = '待确认'
    await load()
    emit('refresh')
  })
}
function openTask(row: Item) {
  const t = props.tasks.find((t) => t.id === row.task_id)
  if (t && !t.deleted_at) emit('edit', t)
  else emit('notify', '任务已移除或在回收站中')
}
async function copy() {
  try {
    await navigator.clipboard.writeText(code.value)
    emit('notify', '已复制，请妥善保管')
  } catch {
    error.value = '请手动复制配对码'
  }
}
onMounted(async () => {
  if (mobile) await load()
  await run(async () => {
    const data = await api<Settings>('/qq/settings')
    reset(data)
    if (!data.sources.length && !items.value.length) tab.value = '连接设置'
  })
  if (mobile) return
  await load()
  timer = window.setInterval(async () => {
    if (tab.value === '连接设置' && !document.hidden && !busy.value) {
      try {
        settings.value = await api<Settings>('/qq/settings')
      } catch {}
    }
  }, 8000)
})
onUnmounted(() => {
  clearInterval(timer)
})
watch(() => props.version, load)
defineExpose({
  settingsTab: () => {
    tab.value = '连接设置'
  },
})
watch(tab, () => {
  code.value = ''
  error.value = ''
})
</script>
<template>
  <div class="content qq">
    <section class="intro">
      <MessagesSquare />
      <div>
        <h2>QQ 消息转任务</h2>
        <p>
          {{
            settings?.mode === 'smart'
              ? '智能模式 · 明确且有时间的请求自动创建'
              : '确认模式 · 由你决定哪些消息加入任务'
          }}
        </p>
      </div>
    </section>
    <div class="modes">
      <button
        v-for="name in ['待确认', '已加入', '手动导入', '连接设置']"
        :aria-pressed="tab === name"
        @click="tab = name"
      >
        {{ name }}{{ name === '待确认' && pending.length ? ' ' + pending.length : '' }}
      </button>
    </div>
    <p v-if="error" class="danger" role="alert">{{ error }}</p>
    <template v-if="tab === '连接设置'">
      <ListenerPanel v-if="mobile" :count="settings?.sources.length || 0" />
      <form class="box" @submit.prevent="save">
        <h2>
          <ShieldCheck />
          允许的 QQ 聊天
        </h2>
        <template v-if="mobile">
          <div class="chat-list">
            <small>
              名单 {{ chats.length }}/50 · {{ changes ? '更改后请保存设置' : '已保存' }}
            </small>
            <div class="chat-row" v-for="chat in chats" :key="chat">
              <span>{{ chat }}</span>
              <button
                type="button"
                :disabled="busy"
                :aria-label="'移除 ' + chat"
                @click="chats = chats.filter((x) => x !== chat)"
              >
                <X />
              </button>
            </div>
          </div>
          <label>
            好友或群聊的通知标题，可一次粘贴多行
            <textarea
              v-model="sources"
              maxlength="5050"
              rows="2"
              placeholder="例如 数据库课程群"
              :disabled="busy"
            ></textarea>
          </label>
          <button
            type="button"
            class="add-chat"
            :disabled="!sources.trim() || busy"
            @click="addChats"
          >
            ＋ 添加聊天
          </button>
          <small>请逐个添加，或每行一个。常见的「[2条]」未读数无需填写。名称中的逗号会保留。</small>
        </template>
        <label v-else>
          每行填写一个好友或群聊的系统通知标题，完整匹配
          <textarea
            maxlength="5050"
            rows="3"
            placeholder="例如 数据库课程群"
            v-model="sources"
          ></textarea>
        </label>
        <label>
          处理方式
          <select v-model="mode">
            <option value="review">逐条确认</option>
            <option value="smart">智能模式 · 明确的请求自动建任务</option>
          </select>
        </label>
        <label v-if="mobile">
          补充关键词（选填）
          <input v-model="keywords" maxlength="930" placeholder="例如 周报，排练，交图" />
          <small>最多 30 个，以逗号分隔。仅命中关键词的消息先进入待确认。</small>
        </label>
        <small v-if="mobile">
          请让 QQ 显示通知正文。按北京时间解析，建议标题可能含原文。清空名单并保存即可停止识别。
        </small>
        <small v-else>
          本地规则识别，时间按北京时间解析。建议标题可能包含原文。清空来源并保存会撤销全部设备。更改名单后请重新连接助手。
        </small>
        <p v-if="mobile && error" class="danger">{{ error }}</p>
        <footer>
          <small v-if="mobile && changes">未保存</small>
          <button class="primary" :disabled="busy">保存设置</button>
        </footer>
      </form>
      <article class="box" v-for="d in mobile ? [] : devices" :key="d.id">
        <h2>
          <component :is="d.icon" />
          {{ d.name }}
        </h2>
        <p v-if="d.id === 'windows'">
          运行 qq-assistant.cmd，粘贴 Windows 配对码，核对接收账号与来源后输入 Y。
        </p>
        <p v-else>
          在电脑启动窗口开启局域网同步，源码版用 start-phone.cmd。在同一私人 Wi-Fi
          下打开安卓助手，粘贴配对码并授权通知使用权。
        </p>
        <small v-if="settings?.devices[d.id]">
          密钥有效至 {{ new Date(settings.devices[d.id]!.expires * 1000).toLocaleDateString() }} ·
          {{
            settings.devices[d.id]?.seen
              ? '最近连接 ' + new Date(settings.devices[d.id]!.seen! * 1000).toLocaleString()
              : '等待连接'
          }}
        </small>
        <footer>
          <button
            v-if="settings?.devices[d.id]"
            class="danger"
            :disabled="busy"
            @click="link(d.id, true)"
          >
            撤销设备
          </button>
          <button
            class="accent"
            :disabled="
              busy ||
              changes ||
              !settings?.sources.length ||
              (d.id === 'android' && !settings.mobile)
            "
            @click="link(d.id)"
          >
            {{ settings?.devices[d.id] ? '更换' : '生成'
            }}{{ d.id === 'windows' ? ' Windows ' : '安卓' }}配对码
          </button>
        </footer>
        <div v-if="code && device === d.id" class="secret">
          <QrcodeVue v-if="device === 'android'" :value="code" :size="200" :margin="3" />
          <small>
            仅本次显示，有效 30 天。只在自己的设备上复制，请勿发送给他人。更换后旧码立即失效。
          </small>
          <code>{{ code }}</code>
          <footer>
            <button @click="copy">
              <Clipboard />
              复制
            </button>
            <button @click="code = ''">隐藏</button>
          </footer>
        </div>
      </article>
    </template>
    <form v-else-if="tab === '手动导入'" class="box" @submit.prevent="submit">
      <label>
        来源
        <input v-model="origin" required maxlength="100" />
      </label>
      <label>
        粘贴一条 QQ 通知
        <textarea
          required
          rows="5"
          v-model="raw"
          maxlength="2000"
          placeholder="请大家明天下午三点前提交实验报告"
        ></textarea>
      </label>
      <small>手动导入始终先进入待确认。请勿粘贴密码或私密信息。</small>
      <footer><button class="primary" :disabled="busy">识别任务</button></footer>
    </form>
    <template v-else>
      <div v-if="!records.length" class="empty">
        <MessagesSquare />
        暂无{{ tab }}的消息
        <button @click="tab = '连接设置'">
          <Settings2 />
          配置消息来源
        </button>
      </div>
      <article class="box" v-for="row in records" :key="row.id">
        <small>
          {{ row.source }} · {{ new Date(row.received_at).toLocaleString() }} ·
          {{
            row.state === 'automatic'
              ? '自动创建'
              : row.state === 'accepted'
                ? '手动确认'
                : '待确认'
          }}
        </small>
        <p v-if="row.state === 'pending'">
          {{ row.split ? '已拆分 · ' : '' }}{{ row.clear ? '时间和请求明确' : '请核对内容与时间'
          }}{{
            row.repeat_rule === 'daily'
              ? ' · 每天重复'
              : row.repeat_rule === 'weekly'
                ? ' · 每周重复'
                : ''
          }}
        </p>
        <small v-if="row.category">分类建议 · {{ row.category }}</small>
        <div v-if="row.state === 'pending' && (change(row) || editing?.id === row.id)">
          <small v-for="item in nearby(row)" :key="item.id">
            同一来源近 10 分钟 · {{ item.title }}
          </small>
          <p v-if="change(row)" class="danger">可能涉及变更，原任务未修改。确认加入会新建任务。</p>
          <button v-for="t in related(row)" @click="emit('edit', t)">
            核对原任务 · {{ t.title }}
          </button>
        </div>
        <form v-if="editing?.id === row.id" @submit.prevent="decide(row, true)">
          <label>
            计划执行日期
            <input type="date" v-model="planned" />
          </label>
          <label v-if="planned">
            重复
            <select v-model="repeat">
              <option :value="null">不重复</option>
              <option value="daily">每天</option>
              <option value="weekly">每周</option>
            </select>
          </label>
          <label>
            任务标题
            <input required maxlength="200" v-model="title" />
          </label>
          <label>
            截止时间
            <input type="datetime-local" v-model="due" />
          </label>
          <label v-if="due">
            {{ mobile ? '任务提醒' : '页面内提醒' }}
            <select v-model="reminder">
              <option :value="null">不提醒</option>
              <option v-for="n in [0, 10, 30, 60, 1440]" :value="n">
                {{ n ? '提前 ' + n + ' 分钟' : '到期时' }}
              </option>
            </select>
          </label>
          <label>
            优先级
            <select v-model="priority">
              <option v-for="(n, k) in levels" :value="k">{{ n }}</option>
            </select>
          </label>
          <footer>
            <button type="button" @click="editing = undefined">取消</button>
            <button class="primary" :disabled="busy">确认加入</button>
          </footer>
        </form>
        <template v-else>
          <h2>{{ row.title }}</h2>
          <p>
            {{ levels[row.priority] }}优先级 ·
            {{
              row.due_date
                ? '截止 ' + new Date(row.due_date).toLocaleString()
                : row.planned_date
                  ? '计划 ' + row.planned_date
                  : '时间待定'
            }}
          </p>
          <footer v-if="row.state === 'pending'">
            <button :disabled="busy" @click="decide(row, false)">
              <X />
              忽略
            </button>
            <button class="primary" @click="start(row)">
              <Check />
              核对并加入
            </button>
          </footer>
          <footer v-else><button class="accent" @click="openTask(row)">查看任务</button></footer>
        </template>
      </article>
    </template>
  </div>
</template>
<style scoped>
.chat-list {
  display: grid;
  gap: 6px;
}
.chat-row,
.add-chat {
  background: var(--tint);
  color: var(--a);
  border-radius: 11px;
}
.chat-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-left: 12px;
  overflow-wrap: anywhere;
}
.chat-row button {
  min-height: 42px;
  flex: none;
}
.add-chat {
  min-height: 42px;
}
.chat-list {
  max-height: 222px;
  overflow-y: auto;
}
.qq {
  max-width: 840px;
}
.intro,
.qq h2 {
  display: flex;
  align-items: center;
  gap: 12px;
  overflow-wrap: anywhere;
}
.intro {
  padding: 22px;
  background: var(--tint);
  border-radius: 17px;
}
.intro > svg {
  width: 33px;
  height: 33px;
  color: var(--a);
}
.qq p,
.qq form {
  margin-top: 8px;
}
.qq .modes {
  margin: 18px 0;
  flex-wrap: wrap;
}
.qq .modes button {
  flex: 1;
  white-space: nowrap;
}
.qq footer {
  flex-wrap: wrap;
  margin-top: 10px;
}
.qq article h2 {
  margin-top: 7px;
}
.secret {
  display: grid;
  gap: 10px;
  padding: 16px;
  background: var(--soft);
  border-radius: 12px;
  margin-top: 10px;
}
.secret code {
  word-break: break-all;
  user-select: all;
}
</style>
