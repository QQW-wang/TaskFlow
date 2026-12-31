<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import { Play, Pause, RotateCcw, Timer } from '@lucide/vue'
import { api, day, pad, mobile, type Session, type Task } from './data'
import { report } from './planner'
import { focusNow } from './focusNow'
const props = defineProps<{
  tasks: Task[]
  sessions: Session[]
  mode: string
  now: number
  user: number
}>()
const emit = defineEmits<{ refresh: []; notify: [string] }>()
const dates = computed(() => {
  const counts = new Map<string, number>()
  for (const t of props.tasks)
    if (t.completed_at) {
      const k = day(t.completed_at)
      counts.set(k, (counts.get(k) || 0) + 1)
    }
  return Array.from({ length: 168 }, (_, i) => {
    const k = day(props.now, i - 167)
    return { date: k, n: counts.get(k) || 0 }
  })
})
const trend = ref<'n' | 'minutes'>('n')
const selectedDay = ref(6)
const week = computed(() => {
  const minutes = new Map<string, number>()
  for (const session of props.sessions) {
    const key = day(session.finished_at)
    minutes.set(key, (minutes.get(key) ?? 0) + session.minutes)
  }
  return dates.value.slice(-7).map((d) => ({ ...d, minutes: minutes.get(d.date) ?? 0 }))
})
const selected = computed(() => week.value[selectedDay.value])
const period = ref(1)
const summary = computed(() => report(props.tasks, props.sessions, props.now, period.value))
const peak = computed(() => Math.max(1, ...week.value.map((x) => x[trend.value])))
const focus = computed(() =>
  props.sessions
    .filter((s) => day(s.finished_at) === day(props.now))
    .reduce((a, s) => a + s.minutes, 0),
)
const imported = !mobile && globalThis.sessionStorage?.getItem('tf-imported') === '1'
const id = (imported ? 'tf-imported-clock-' : 'tf-clock-') + props.user
const minutes = ref(25),
  seconds = ref(1500),
  end = ref(0),
  task = ref<number | null>(null),
  saving = ref(false)
let timer: number
let sessionId: string | undefined
function newSessionId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('')
}
const suggestion = computed(() =>
  props.mode === '专注' && !end.value && !saving.value && seconds.value === minutes.value * 60
    ? focusNow(props.tasks, props.sessions, props.now)
    : undefined,
)
function useSuggestion() {
  const shown = suggestion.value
  if (!shown) return
  const current = focusNow(props.tasks, props.sessions, Date.now())
  if (current?.t.id !== shown.t.id || current.minutes !== shown.minutes) {
    emit('notify', '空档已变化，请稍后重新选择')
    return
  }
  task.value = shown.t.id
  minutes.value = shown.minutes
  reset()
  emit('notify', '已填入计时器，点击开始专注后计时')
}
function store() {
  localStorage.setItem(
    id,
    JSON.stringify([minutes.value, seconds.value, end.value, task.value, sessionId]),
  )
}
function reset() {
  sessionId = undefined
  end.value = 0
  seconds.value = minutes.value * 60
  store()
}
function toggle() {
  sessionId ||= newSessionId()
  end.value = end.value ? 0 : Date.now() + seconds.value * 1000
  store()
}
async function tick() {
  if (!end.value || saving.value) return
  seconds.value = Math.max(0, Math.ceil((end.value - Date.now()) / 1000))
  if (seconds.value > 0) return
  const deadline = end.value
  const payload = { minutes: minutes.value, task_id: task.value, session_id: sessionId }
  saving.value = true
  end.value = 0
  const sameTimer = () => {
    try {
      const saved = JSON.parse(localStorage.getItem(id) || '[]')
      return saved[2] === deadline && saved[4] === payload.session_id
    } catch {
      return false
    }
  }
  const finish = async () => {
    try {
      if (!sameTimer()) return restore()
      await api('/focus', 'POST', payload)
      emit('notify', '专注完成，休息一下吧！')
      emit('refresh')
      if (sameTimer()) reset()
      else restore()
    } catch {
      if (!sameTimer()) return restore()
      seconds.value = 0
      store()
      emit('notify', '尚未确认保存，请重试或核对统计')
    } finally {
      saving.value = false
    }
  }
  if (navigator.locks) await navigator.locks.request(id, finish)
  else await finish()
}
function restore() {
  const raw = localStorage.getItem(id)
  if (!raw) return
  try {
    const saved = JSON.parse(raw)
    if (!Array.isArray(saved) || saved.length < 4) return
    ;[minutes.value, seconds.value, end.value, task.value, sessionId] = saved
    if (end.value && !sessionId) {
      sessionId = newSessionId()
      store()
    }
  } catch {
    emit('notify', '本机计时状态无法读取，请重置计时器')
  }
}
function sync(e: StorageEvent) {
  if (e.key === id) restore()
}
onMounted(() => {
  restore()
  timer = window.setInterval(tick, 500)
  window.addEventListener('storage', sync)
})
onUnmounted(() => {
  clearInterval(timer)
  window.removeEventListener('storage', sync)
})
watch(
  () => props.tasks,
  (ts) => {
    if (task.value && !ts.some((t) => t.id === task.value)) task.value = null
  },
)
</script>
<template>
  <div class="content">
    <template v-if="mode === '统计'">
      <h1>效率报告</h1>
      <div class="metrics">
        <article>
          今日完成
          <strong>{{ week.at(-1)?.n }}</strong>
        </article>
        <article>
          近七天完成
          <strong>{{ week.reduce((a, b) => a + b.n, 0) }}</strong>
        </article>
        <article>
          今日专注（分钟）
          <strong>{{ focus }}</strong>
        </article>
      </div>
      <section class="box">
        <header>
          <h2>效率复盘</h2>
          <div class="inline">
            <button v-for="n in [1, 7]" :class="{ accent: period === n }" @click="period = n">
              {{ n === 1 ? '今日' : '近七天' }}
            </button>
          </div>
        </header>
        <p>
          新增 {{ summary.created }} 项，完成 {{ summary.done }} 项，专注 {{ summary.focus }} 分钟。
        </p>
        <p v-if="summary.dated">
          有截止时间的 {{ summary.dated }} 项已完成任务中，{{ summary.onTime }} 项按时完成，{{
            summary.dated - summary.onTime
          }}
          项延迟完成。
        </p>
        <p v-if="summary.overdue.length">
          目前仍有 {{ summary.overdue.length }} 项逾期，建议先处理最早到期的「{{
            summary.overdue[0].title
          }}」。
        </p>
        <p v-else>目前没有逾期任务。</p>
      </section>
      <section class="box">
        <header style="flex-wrap: wrap">
          <h2>七日趋势</h2>
          <div class="modes">
            <button :aria-pressed="trend === 'n'" @click="trend = 'n'">完成量</button>
            <button :aria-pressed="trend === 'minutes'" @click="trend = 'minutes'">专注分钟</button>
          </div>
        </header>
        <div class="bars">
          <button
            v-for="(d, i) in week"
            :key="d.date"
            :aria-pressed="selectedDay === i"
            @click="selectedDay = i"
            :aria-label="d.date + ' 完成 ' + d.n + ' 项，专注 ' + d.minutes + ' 分钟'"
          >
            <b>{{ d[trend] }}</b>
            <i :style="{ height: (d[trend] / peak) * 120 + 'px' }"></i>
            <small>{{ d.date.slice(-5) }}</small>
          </button>
        </div>
        <p role="status">
          {{ selected.date }} · 完成 {{ selected.n }} 项 · 专注 {{ selected.minutes }} 分钟
        </p>
      </section>
      <section class="box">
        <header>
          <h2>任务热力图</h2>
          <small>最近 24 周 · 每日完成量</small>
        </header>
        <div class="heat">
          <span
            v-for="d in dates"
            :title="d.date + ' · ' + d.n + ' 项'"
            :style="{
              backgroundColor: d.n
                ? 'color-mix(in srgb,var(--a) ' + Math.min(100, 25 + d.n * 15) + '%,var(--soft))'
                : 'var(--soft)',
            }"
          ></span>
        </div>
        <small>{{ dates[0].date }}　至　{{ dates.at(-1)?.date }}　·　颜色越深，完成越多</small>
      </section>
    </template>
    <section v-else class="box focus">
      <h2>
        <Timer />
        番茄专注
      </h2>
      <p>今天已专注 {{ focus }} 分钟</p>
      <div
        v-if="suggestion && (task !== suggestion.t.id || minutes !== suggestion.minutes)"
        class="focus-tip"
      >
        <strong>现在适合做 · {{ suggestion.t.title }}</strong>
        <small>{{ suggestion.reason }}</small>
        <button class="accent" @click="useSuggestion">
          填入计时器 · {{ suggestion.minutes }} 分钟
        </button>
      </div>
      <select aria-label="关联任务" v-model="task" :disabled="!!end || saving || !seconds">
        <option :value="null">自由专注</option>
        <option v-for="t in tasks" :value="t.id">{{ t.title }}</option>
      </select>
      <div
        class="dial"
        :style="{
          background:
            'conic-gradient(var(--a) ' + 100 * (1 - seconds / (60 * minutes)) + '%, var(--soft) 0)',
        }"
      >
        <b>{{ pad(Math.floor(seconds / 60)) }}:{{ pad(seconds % 60) }}</b>
      </div>
      <div class="inline">
        <button
          v-for="m in [1, 15, 25, 45]"
          :disabled="!!end || saving"
          :class="{ accent: m === minutes }"
          @click="
            () => {
              minutes = m
              reset()
            }
          "
        >
          {{ m }} 分
        </button>
      </div>
      <div class="inline">
        <button class="primary" :disabled="saving" @click="toggle">
          <Pause v-if="end" />
          <Play v-else />
          {{ end ? '暂停' : seconds ? '开始专注' : '重试保存' }}
        </button>
        <button @click="reset" :disabled="saving">
          <RotateCcw />
          重置
        </button>
      </div>
    </section>
  </div>
</template>
