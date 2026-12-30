<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { Smartphone, RefreshCw } from '@lucide/vue'
import { settingHint, powerRows, type Device } from './device'

defineProps<{ count: number }>()

const stages = {
  initial: '尚未收到服务启动回调',
  created: '服务已启动，尚未绑定',
  bound: '已收到绑定请求，等待系统确认',
  disconnected: '系统已断开监听',
  destroyed: '监听服务已停止',
  connected: '监听已连接',
}
type Link = Device & {
  granted?: boolean
  phase: 'idle' | 'waiting' | 'connected' | 'timeout' | 'denied' | 'failed' | 'unavailable'
  stage?: keyof typeof stages
  repair?: boolean
  attempts?: number
  android?: string
  result?: string
  time?: number
  probe?: {
    seconds: number
    callbacks: number
    empty: number
    automatic: number
    pending: number
    duplicates: number
    ignored: number
    disconnects: number
  }
}
const link = ref<Link>({ phase: 'idle' })
const hint = computed(() => settingHint(link.value))
const waiting = computed(() => link.value.phase === 'waiting')
const connected = computed(() => link.value.phase === 'connected' && link.value.granted)
const problem = computed(() => link.value.granted && !connected.value && !waiting.value)
const title = computed(() => {
  const s = link.value
  if (s.phase === 'unavailable') return '无法读取授权状态'
  if (!s.granted) return '需要通知使用权'
  if (connected.value) return '监听已连接'
  if (waiting.value) return s.repair ? '正在修复监听' : '正在连接通知服务'
  if (s.phase === 'denied') return '系统拒绝了连接请求'
  if (s.phase === 'failed') return '无法发起连接请求'
  if (s.phase === 'timeout') return s.repair ? '修复后仍未连接' : '监听连接超时'
  return '监听未连接'
})

function refresh(repair = false) {
  try {
    const app = window.TaskFlowMobile
    link.value = JSON.parse(repair ? app.repairListener() : app.listenerStatus())
  } catch {
    link.value = { phase: 'unavailable' }
  }
}
function diagnose(enable: boolean) {
  try {
    link.value = JSON.parse(window.TaskFlowMobile.listenerDiagnostic(enable))
  } catch {
    link.value = { phase: 'unavailable' }
  }
}
function authorize() {
  window.TaskFlowMobile.openAccessSettings()
}
function appSettings() {
  window.TaskFlowMobile.openAppSettings()
}
function resume() {
  if (!document.hidden) refresh()
}
let timer: number
onMounted(() => {
  refresh()
  window.addEventListener('taskflow-resume', resume)
  timer = window.setInterval(resume, 1000)
})
onUnmounted(() => {
  window.removeEventListener('taskflow-resume', resume)
  clearInterval(timer)
})
</script>

<template>
  <article class="box listener">
    <h2>
      <Smartphone />
      本机通知识别
    </h2>
    <p>
      授权状态 · {{ link.granted === undefined ? '未知' : link.granted ? '已授权' : '未授权' }} ·
      已保存 {{ count }} 个聊天
    </p>
    <div class="state" role="status">
      <b :class="{ monitoring: connected, danger: problem || link.phase === 'unavailable' }">
        {{ title }}
      </b>
      <template v-if="connected">
        <span v-if="!count">请在下方添加聊天并保存设置。</span>
        <span v-else-if="link.time">
          {{ new Date(link.time).toLocaleTimeString() }} · {{ link.result }}
        </span>
        <span v-else>等候 QQ 新通知</span>
      </template>
      <span v-else-if="waiting">第 {{ link.attempts }} / 2 次尝试，最多等待 10 秒。</span>
      <span v-else-if="problem && link.stage">
        {{ stages[link.stage] }} · Android {{ link.android }}
      </span>
      <span v-else>
        系统授权覆盖其他应用的通知。仅识别名单内的 QQ
        通知。开启跨端同步后，已生成的任务会共享到电脑。
      </span>
    </div>
    <p v-if="link.restricted" class="danger">
      系统已限制 TaskFlow 后台运行，请检查应用的电池设置。
    </p>
    <template v-if="problem">
      <p v-if="!link.repair">修复会重新注册 TaskFlow 的通知监听服务，保留任务和聊天名单。</p>
      <p v-else>请打开「管理通知使用权」，仅关闭 TaskFlow 的开关，等几秒再开启，然后回到这里。</p>
    </template>
    <details v-if="problem || connected" :open="problem || link.restricted">
      <summary>锁屏后漏收？检查后台设置</summary>
      <div v-for="[label, value] in powerRows(link)" :key="label">{{ label }} · {{ value }}</div>
      <p v-if="connected">先确认锁屏时 QQ 有显示正文的新通知，再核对聊天名单和上方识别结果。</p>
      <p class="hint">
        <b>{{ hint.label }}</b>
        · 可在系统设置中搜索「{{ hint.terms }}」，检查 TaskFlow 的后台权限。名称因系统版本而异。
      </p>
      <small>未豁免也能正常接收通知。仅在反复漏收时尝试调整，放宽限制可能增加耗电。</small>
    </details>
    <section v-if="link.granted && (link.probe || (connected && count))" class="state">
      <b>名单内通知诊断</b>
      <small>只统计数量，不保存聊天名或正文。原识别模式照常工作。可锁屏后用虚构消息测试。</small>
      <template v-if="link.probe">
        <span>
          {{ link.probe.seconds ? '剩余 ' + link.probe.seconds + ' 秒' : '诊断结束' }} · 监听断开
          {{ link.probe.disconnects }} 次
        </span>
        <span>匹配通知 {{ link.probe.callbacks }} 次 · 无正文 {{ link.probe.empty }} 次</span>
        <span>自动处理 {{ link.probe.automatic }} 条 · 待确认 {{ link.probe.pending }} 条</span>
        <span>重复 {{ link.probe.duplicates }} 条 · 过滤或历史 {{ link.probe.ignored }} 条</span>
        <small v-if="!link.probe.callbacks">
          暂未匹配。请检查 QQ 是否显示具体聊天标题、聊天名单和监听状态。
        </small>
        <small v-else-if="link.probe.empty">请检查 QQ 通知是否允许显示消息正文。</small>
        <small>一条通知可能包含多条消息。结束后可查看 5 分钟，进程退出会清除统计。</small>
        <button type="button" @click="diagnose(false)">
          {{ link.probe.seconds ? '停止并清除统计' : '清除统计' }}
        </button>
      </template>
      <button v-else type="button" class="accent" @click="diagnose(true)">开始 5 分钟诊断</button>
    </section>
    <footer>
      <button v-if="problem" type="button" class="primary" @click="refresh(true)">
        <RefreshCw />
        {{ link.repair ? '再次修复' : '修复监听' }}
      </button>
      <button
        v-if="!waiting"
        type="button"
        :class="link.granted ? 'accent' : 'primary'"
        @click="authorize"
      >
        {{ link.granted === false ? '开启通知使用权' : '管理通知使用权' }}
      </button>
      <button
        v-if="problem || connected || link.restricted"
        type="button"
        class="accent"
        @click="appSettings"
      >
        应用信息
      </button>
    </footer>
  </article>
</template>

<style scoped>
.listener {
  display: grid;
  gap: 10px;
  font-size: 13px;
}
h2 {
  display: flex;
  align-items: center;
  gap: 10px;
}
.state {
  display: grid;
  gap: 4px;
  background: var(--soft);
  border-radius: 11px;
  padding: 12px;
}
.state b {
  font-size: 15px;
}
.monitoring {
  color: var(--green);
}
.hint {
  color: var(--ink);
}
details {
  line-height: 1.65;
  overflow-wrap: anywhere;
}
summary {
  cursor: pointer;
  font-weight: 600;
  padding: 6px 0;
}
footer {
  flex-wrap: wrap;
  justify-content: flex-start;
  gap: 4px;
}
footer:empty {
  display: none;
}
footer button {
  min-height: 42px;
}
</style>
