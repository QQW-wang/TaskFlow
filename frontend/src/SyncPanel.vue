<script setup lang="ts">
import { ref, computed, onUnmounted, watch } from 'vue'
import { Monitor, Smartphone, RefreshCw, ShieldCheck } from '@lucide/vue'
import QrcodeVue from 'qrcode.vue'
import { api, mobile, states, levels } from './data'
import type { Conflict, SyncState } from './sync'
import { fillOrdinary, needsReview } from './conflicts'

const props = defineProps<{ state?: SyncState }>()
const emit = defineEmits<{ command: [string, string?]; refresh: [] }>()
const code = ref(''),
  error = ref(''),
  busy = ref(false),
  copied = ref(false)
const choices = ref<Record<string, string>>({})
const pendingOnly = ref(false)
const changed = ref(false)
const conflicts = computed(() => props.state?.conflicts || [])
const remaining = computed(() => pending.value.length)
const ready = computed(() => remaining.value === 0)
const pending = computed(() => conflicts.value.filter((c) => !choices.value[c.ticket]))
const ordinary = computed(() => pending.value.filter((c) => !needsReview(c)).length)
const phoneCount = computed(
  () => conflicts.value.filter((c) => choices.value[c.ticket] === 'phone').length,
)
watch(conflicts, (rows) => {
  const active = new Set(rows.map((r) => r.ticket))
  if (!rows.length) changed.value = false
  if (rows.length < 2) pendingOnly.value = false
  for (const key of Object.keys(choices.value)) {
    if (active.has(key)) continue
    delete choices.value[key]
    if (rows.length) changed.value = true
  }
})
const last = computed(() => (mobile ? props.state?.last : (props.state?.seen || 0) * 1000))
let expiry: number
function hide() {
  code.value = ''
  copied.value = false
  clearTimeout(expiry)
}
watch(
  () => props.state?.inviting,
  (inviting) => {
    if (inviting === false) hide()
  },
)
onUnmounted(hide)
async function desktop(revoke = false) {
  busy.value = true
  error.value = ''
  hide()
  try {
    if (revoke) await api('/sync/pair', 'DELETE')
    else {
      const data = await api<{ code: string }>('/sync/pair', 'POST')
      code.value = data.code
      expiry = window.setTimeout(hide, 300000)
    }
    emit('refresh')
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
async function copy() {
  try {
    await navigator.clipboard.writeText(code.value)
    copied.value = true
  } catch {
    error.value = '请手动选中并复制配对码'
  }
}
function pair() {
  emit('command', 'pair', code.value.trim())
  hide()
}
const fields: Record<string, string> = {
  name: '项目',
  color: '颜色',
  title: '任务',
  description: '备注',
  project: '所属项目',
  status: '状态',
  priority: '优先级',
  deleted_at: '移到回收站',
  due_date: '截止',
  planned_date: '计划',
  schedule: '日程',
  completed_at: '完成',
  created_at: '创建',
  sort_order: '排序',
  reminder_minutes: '提前提醒（分钟）',
  tags: '标签',
  subtasks: '子任务',
  repeat_rule: '重复',
  next_created: '已生成下一期',
  previous_status: '之前状态',
  minutes: '专注分钟',
  task: '关联任务',
  finished_at: '专注结束',
}
function detail(c: Conflict, side: 'phone' | 'pc') {
  const v = c[side],
    other = side === 'phone' ? c.pc : c.phone
  if (!v) return '已永久删除'
  return Object.keys(fields)
    .filter(
      (k) =>
        k in v &&
        (k === 'name' || k === 'title' || JSON.stringify(v[k]) !== JSON.stringify(other?.[k])),
    )
    .map((k) => {
      const x = v[k]
      let text = x == null ? '无' : String(x)
      if (k === 'schedule' && x) {
        const s = x as { start: string | null; minutes: number; alerts: number[] }
        text =
          (s.start ?? '未定时') +
          ' · ' +
          s.minutes +
          ' 分钟' +
          s.alerts
            .map((n) =>
              n < 0 ? ' · 逾期 15 分钟' : n === 0 ? ' · 到期时提醒' : ' · 提前 ' + n + ' 分钟',
            )
            .join('')
      }
      if (x && (k.endsWith('_at') || k === 'due_date')) text = new Date(String(x)).toLocaleString()
      if (k === 'status' || k === 'previous_status') text = states[x as keyof typeof states]
      if (k === 'priority') text = levels[x as keyof typeof levels]
      if (k === 'repeat_rule' && x)
        text = ({ daily: '每天', weekly: '每周', monthly: '每月' } as Record<string, string>)[text]
      if (typeof x === 'boolean') text = x ? '是' : '否'
      if (Array.isArray(x))
        text =
          x.map((s) => (typeof s === 'string' ? s : (s.done ? '☑ ' : '☐ ') + s.title)).join('、') ||
          '无'
      return fields[k] + ' · ' + text
    })
    .join('\n')
}
</script>
<template>
  <div class="sync-panel">
    <section class="link-state" role="status">
      <component :is="mobile ? Monitor : Smartphone" />
      <div>
        <strong>
          {{
            state?.busy
              ? state.inspecting
                ? '正在统计本机变更…'
                : '正在连接电脑…'
              : state?.paired
                ? mobile
                  ? '已配对 · ' + state.account
                  : '已配对安卓手机'
                : '尚未配对'
          }}
        </strong>
        <p v-if="last && state?.paired">
          {{ mobile ? '上次同步' : '上次联系' }} · {{ new Date(last).toLocaleString() }}
        </p>
        <p v-else>仅限同一可信局域网</p>
      </div>
    </section>
    <p>
      双向共享项目、任务（含 QQ 生成的任务和来源备注）、回收站及已完成的专注记录。QQ
      名单和待确认建议留在各自设备。
    </p>
    <template v-if="mobile">
      <button :disabled="state?.busy" @click="emit('command', 'inspect')">
        {{ state?.pending ? '刷新本机待同步统计' : '查看本机待同步变更' }}
      </button>
      <section v-if="state?.pending" class="decision" role="status">
        <strong>
          本机待同步 {{ state.pending.added + state.pending.edited + state.pending.removed }} 条
        </strong>
        <p>
          新增 {{ state.pending.added }} · 修改 {{ state.pending.edited }} · 删除标记
          {{ state.pending.removed }}
        </p>
        <p>
          任务 {{ state.pending.task }} · 项目 {{ state.pending.project }} · 专注
          {{ state.pending.focus }}
        </p>
        <small v-if="state.pending.trash || state.pending.removed" class="danger">
          变更中有 {{ state.pending.trash }} 项任务在回收站，{{ state.pending.removed }}
          条删除标记。同步前建议导出加密备份。
        </small>
        <small>
          {{ new Date(state.pending.checked).toLocaleString() }}
          的本机统计。未连接电脑检查，实际结果取决于两端变更和冲突选择。
        </small>
      </section>
      <template v-if="state?.paired">
        <button :disabled="state.busy" @click="emit('command', 'probe')">检查电脑连接</button>
        <small>只发送空变更请求，不上传任务，不更新上次同步时间。</small>
        <section v-if="state.connection" role="status" class="decision">
          <strong>电脑已响应 · {{ state.connection.version || '未提供版本号' }}</strong>
          <small>{{ new Date(state.connection.checked).toLocaleString() }}</small>
          <p v-if="!state.connection.schedule" class="danger">
            未确认支持日程，请将电脑升级至 2.6 或以上。
          </p>
          <p v-else>支持日程同步</p>
          <small>加密副本接收 · {{ state.connection.backup ? '支持' : '未确认' }}</small>
          <small>冲突重试保留选择 · {{ state.connection.retryChoices ? '支持' : '未确认' }}</small>
        </section>
        <p v-if="!last">
          请核对电脑账号。首次同步会合并两端记录，此后删除和恢复也会同步。此手机的记录将绑定到该账号。
        </p>
        <label v-else class="inline">
          <input
            type="checkbox"
            :checked="state.auto"
            :disabled="state.busy"
            @change="emit('command', 'auto', state.auto ? 'off' : 'on')"
          />
          手机应用在前台时自动同步（约每 30 秒）
        </label>
        <template v-if="conflicts.length">
          <strong class="danger">{{ conflicts.length }} 处冲突 · 请选择要保留的版本</strong>
          <p v-if="changed" role="alert">冲突已更新，请复核变动项。仍有效的选择已保留。</p>
          <p role="status">
            还有 {{ remaining }} 处未选择，其中 {{ remaining - ordinary }} 处需逐条核对。 已选手机
            {{ phoneCount }} 处，电脑 {{ conflicts.length - remaining - phoneCount }} 处。
            确认后整条记录会应用到两端。可先在数据安全中心导出加密备份。
          </p>
          <template v-if="ordinary">
            <small>仅填入未选择的标题、备注、优先级或标签冲突，可逐条改选。</small>
            <button
              :disabled="state.busy"
              @click="choices = fillOrdinary(conflicts, choices, 'phone')"
            >
              普通修改选手机（{{ ordinary }}）
            </button>
            <button
              :disabled="state.busy"
              @click="choices = fillOrdinary(conflicts, choices, 'pc')"
            >
              普通修改选电脑（{{ ordinary }}）
            </button>
          </template>
          <button
            v-if="remaining < conflicts.length"
            class="accent"
            :disabled="state.busy"
            @click="choices = {}"
          >
            重置选择
          </button>
          <label v-if="conflicts.length > 1" class="inline">
            <input type="checkbox" v-model="pendingOnly" :disabled="state.busy" />
            只看未选项（{{ remaining }}）
          </label>
          <small v-if="pendingOnly && ready">已全部选择，取消筛选可复核全部记录。</small>
          <div
            v-for="c in pendingOnly && conflicts.length > 1 ? pending : conflicts"
            :key="c.ticket"
            class="decision"
          >
            <strong v-if="needsReview(c)" class="danger">{{ needsReview(c) }} · 请逐条核对</strong>
            <label v-for="side in ['phone', 'pc'] as const" :key="side">
              <span class="inline">
                <input
                  type="radio"
                  :name="c.ticket"
                  v-model="choices[c.ticket]"
                  :value="side"
                  :disabled="state.busy"
                />
                保留{{ side === 'phone' ? '手机' : '电脑' }}版本
              </span>
              <small>{{ detail(c, side) }}</small>
            </label>
          </div>
        </template>
        <button
          class="primary"
          :disabled="state.busy || !ready"
          @click="emit('command', 'run', JSON.stringify(choices))"
        >
          <RefreshCw />
          {{ conflicts.length ? '确认选择并同步' : last ? '立即同步' : '确认合并并同步' }}
        </button>
        <button class="danger" :disabled="state.busy" @click="emit('command', 'forget')">
          断开连接并保留本机数据
        </button>
        <small>断开后可重新配对原账号。也可在电脑上撤销授权。</small>
      </template>
      <form v-else @submit.prevent="pair">
        <p>
          在电脑 TaskFlow 启动窗口开启局域网同步，再打开「跨端同步」。用手机离线扫码工具复制二维码中的文字，粘贴到下方。
        </p>
        <label>
          电脑配对码
          <input
            type="password"
            autocomplete="off"
            v-model="code"
            placeholder="粘贴以 tf2 开头的配对码"
            maxlength="200"
            required
          />
        </label>
        <button class="primary" :disabled="state?.busy || !code.trim()">
          <ShieldCheck />
          配对电脑
        </button>
      </form>
    </template>
    <template v-else-if="state">
      <p v-if="!state.enabled">
        请在 TaskFlow 启动窗口选择与手机同一网络的地址，点「开启局域网同步」，再重新打开此面板。源码版请用 start-phone.cmd 启动。
      </p>
      <template v-else>
        <p>在安卓独立版打开「我的 → 跨端同步」。每个账号可连接一台手机，配对成功会替换原设备。</p>
        <div v-if="code" class="invite">
          <QrcodeVue :value="code" :size="208" :margin="4" />
          <small>5 分钟内单次有效。请勿分享或使用在线扫码服务。</small>
          <code>{{ code }}</code>
          <footer>
            <button @click="copy">{{ copied ? '已复制' : '复制配对码' }}</button>
            <button @click="hide">隐藏</button>
          </footer>
        </div>
        <button v-else class="primary" :disabled="busy" @click="desktop()">
          <Smartphone />
          生成手机配对码
        </button>
      </template>
      <button
        v-if="state.paired || state.inviting || code"
        class="danger"
        :disabled="busy"
        @click="desktop(true)"
      >
        撤销手机授权和配对码
      </button>
      <small>同步由手机发起。请保持电脑服务运行，退出网页不会撤销授权。</small>
    </template>
    <p v-if="state?.checkError" class="danger" role="alert">{{ state.checkError }}</p>
    <p v-if="state?.error || error" class="danger" role="alert">
      {{ state?.error ? '上次操作 · ' + state.error : error }}
    </p>
  </div>
</template>
<style scoped>
.sync-panel,
.invite,
.decision {
  display: grid;
  gap: 13px;
  min-width: 0;
  font-size: 13px;
}
.link-state {
  display: flex;
  gap: 13px;
  align-items: center;
  padding: 14px;
  background: var(--tint);
  border-radius: 12px;
  overflow-wrap: anywhere;
}
.link-state svg {
  color: var(--a);
  width: 24px;
  height: 24px;
}
.invite {
  justify-items: center;
}
.invite code {
  font-size: 11px;
  user-select: all;
  overflow-wrap: anywhere;
}
.decision {
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 12px;
}
.decision small {
  white-space: pre-wrap;
  max-height: 150px;
  overflow: auto;
}
.sync-panel button {
  min-height: 42px;
}
</style>
