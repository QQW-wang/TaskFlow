<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { CalendarRange, ChevronRight, RefreshCw } from '@lucide/vue'
import { api, day, getVersion, type Task, type Session } from './data'
import { changes, planAhead, reversePlan, type Change, type Settings } from './autoplan'
import { clock } from './planner'

const props = defineProps<{ tasks: Task[]; sessions: Session[]; now: number }>()
const emit = defineEmits<{ edit: [Task]; applied: [Change[]]; refresh: [] }>()
const options = ref<Settings>({
  days: 3,
  budget: 120,
  from: 480,
  until: 1320,
  carry: true,
  predict: true,
})
const hours = Array.from({ length: 19 }, (_, i) => (i + 5) * 60)
const preview = shallowRef<ReturnType<typeof planAhead>>()
const picked = ref<number[]>([])
const busy = ref(false)
const problem = ref('')
let version = 0
const chosen = computed(
  () => preview.value?.proposals.filter((p) => picked.value.includes(p.t.id)) ?? [],
)
const minutes = computed(() => chosen.value.reduce((n, p) => n + p.minutes, 0))
const daily = computed(
  () =>
    preview.value?.loads.map(({ date }) => {
      const rows = preview
        .value!.proposals.filter((p) => p.date === date)
        .sort((a, b) => a.at - b.at)
      return {
        date,
        rows,
        total: rows.reduce((sum, p) => sum + (picked.value.includes(p.t.id) ? p.minutes : 0), 0),
      }
    }) ?? [],
)
function clear() {
  preview.value = undefined
  picked.value = []
  problem.value = ''
}
watch(options, clear, { deep: true })
watch([() => props.tasks, () => props.sessions], () => {
  if (preview.value && !busy.value) {
    clear()
    problem.value = '任务或专注记录已更新，请重新生成。'
  }
})
function generate() {
  clear()
  try {
    version = getVersion()
    preview.value = planAhead(props.tasks, props.sessions, Date.now(), options.value)
    picked.value = preview.value.proposals.filter((p) => !p.late && !p.moved).map((p) => p.t.id)
  } catch (e) {
    problem.value = (e as Error).message
  }
}
async function apply() {
  if (busy.value || !chosen.value.length) return
  const now = Date.now()
  if (chosen.value.some((p) => Date.parse(p.date + 'T' + clock(p.at)) + 60000 <= now)) {
    problem.value = '有开始时间已经过去，请重新生成。'
    return
  }
  const batch = changes(chosen.value)
  busy.value = true
  problem.value = ''
  try {
    await api('/tasks/plan', 'POST', { changes: batch }, version)
    clear()
    emit('applied', reversePlan(batch))
  } catch (e) {
    clear()
    problem.value = (e as Error).message
    emit('refresh')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="assistant" aria-label="自动排程">
    <div class="headline">
      <CalendarRange />
      <b>自动排程</b>
      <small>本机计算 · 确认后保存</small>
    </div>
    <fieldset :disabled="busy">
      <label>
        安排范围
        <select v-model="options.days">
          <option v-for="n in [1, 3, 7]" :value="n">
            {{ n === 1 ? '仅今天' : '含今天共 ' + n + ' 天' }}
          </option>
        </select>
      </label>
      <label>
        每日新增上限
        <select v-model="options.budget">
          <option v-for="n in [30, 60, 90, 120, 180, 240, 360, 480]" :value="n">
            {{ n }} 分钟
          </option>
        </select>
      </label>
      <label>
        每天从
        <select v-model="options.from">
          <option v-for="n in hours.slice(0, -1)" :value="n">{{ clock(n) }}</option>
        </select>
      </label>
      <label>
        每天到
        <select v-model="options.until">
          <option v-for="n in hours.slice(1)" :value="n">{{ clock(n) }}</option>
        </select>
      </label>
      <label class="toggle">
        <input type="checkbox" v-model="options.carry" />
        为错过计划的未完成任务另找时段
      </label>
      <label class="toggle">
        <input type="checkbox" v-model="options.predict" />
        未设时长时参考历史专注记录
      </label>
    </fieldset>
    <small>保留未来已定时段，按截止余量、优先级和进度安排连续空档。每批最多 35 项。</small>
    <button class="primary" :disabled="busy" @click="generate">
      <RefreshCw />
      {{ preview ? '重新生成' : '生成排程预览' }}
    </button>
    <p v-if="problem" role="alert" class="danger">{{ problem }}</p>
    <template v-if="preview">
      <small v-if="preview.proposals.length">
        改期或晚于截止的建议默认不勾选。不会改动截止时间和提醒。
      </small>
      <div v-for="d in daily" :key="d.date" class="day">
        <header>
          <b>
            {{ d.date === day(now) ? '今天' : d.date.slice(5) }} ·
            {{ new Date(d.date + 'T12:00').toLocaleDateString('zh-CN', { weekday: 'short' }) }}
          </b>
          <span>{{ d.total }} / {{ options.budget }} 分钟</span>
        </header>
        <progress :max="options.budget" :value="d.total" />
        <small v-if="!d.rows.length">没有新增安排</small>
        <div v-for="p in d.rows" :key="p.t.id" class="item">
          <label class="pick">
            <input type="checkbox" :value="p.t.id" v-model="picked" :disabled="busy" />
            <span>
              <strong>{{ clock(p.at) }}–{{ clock(p.end) }}　{{ p.t.title }}</strong>
              <small>{{ p.reason }}</small>
              <small>{{ p.minutes }} 分钟 · {{ p.estimate }}</small>
              <small v-if="p.moved" class="accent">
                原计划 {{ p.t.planned_date }} {{ p.t.schedule?.start }}
              </small>
              <small v-if="p.late" class="danger">
                晚于截止时间 · {{ new Date(p.t.due_date!).toLocaleString() }}
              </small>
            </span>
          </label>
          <button :aria-label="'编辑' + p.t.title" :disabled="busy" @click="emit('edit', p.t)">
            <ChevronRight />
          </button>
        </div>
      </div>
      <details v-if="preview.pending.length">
        <summary>还有 {{ preview.pending.length }} 项未排入</summary>
        <button v-for="p in preview.pending.slice(0, 10)" :key="p.t.id" @click="emit('edit', p.t)">
          {{ p.t.title }} · {{ p.minutes }} 分钟 ·
          {{
            p.minutes > options.budget
              ? '超过每日上限'
              : preview.proposals.length >= 35
                ? '已达本批上限'
                : '可用时段不足'
          }}
        </button>
        <small v-if="preview.pending.length > 10">显示前 10 项，可提高上限或扩大时段。</small>
      </details>
      <div class="actions3">
        <button :disabled="busy" @click="clear">取消</button>
        <button class="primary" :disabled="busy || !chosen.length" @click="apply">
          {{ busy ? '正在保存…' : '确认安排 ' + chosen.length + ' 项 · ' + minutes + ' 分钟' }}
        </button>
      </div>
    </template>
  </section>
</template>
<style scoped>
.assistant {
  display: grid;
  gap: 12px;
  min-width: 0;
  padding: 16px 0;
  border-bottom: 1px solid var(--line);
}
.headline,
.actions3,
.toggle,
.item {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.headline svg {
  color: var(--a);
}
.headline small,
.actions3 .primary {
  margin-left: auto;
}
fieldset {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin: 0;
  border: none;
  padding: 0;
  min-width: 0;
}
select {
  padding: 9px 6px;
  font-size: 14px;
}
.toggle {
  grid-column: 1/-1;
  flex-wrap: nowrap;
}
input[type='checkbox'] {
  width: 17px;
  height: 17px;
  margin: 0;
  flex: none;
}
.day {
  background: var(--bg);
  border-radius: 12px;
  padding: 12px;
  min-width: 0;
}
.day header {
  font-size: 13px;
  flex-wrap: wrap;
}
.day header span {
  font-size: 12px;
  color: var(--muted);
}
progress {
  width: 100%;
  height: 6px;
  display: block;
  margin: 8px 0;
  border: 0;
  background: var(--line);
  border-radius: 6px;
}
.item {
  flex-wrap: nowrap;
  border-top: 1px solid var(--line);
}
.pick {
  grid-template-columns: 18px minmax(0, 1fr);
  align-items: start;
  flex: 1;
  padding: 12px 0;
  gap: 10px;
  cursor: pointer;
  overflow-wrap: anywhere;
}
.pick strong {
  display: block;
  font-size: 14px;
}
.pick small {
  display: block;
  margin-top: 3px;
  font-weight: 400;
}
.item button {
  padding: 8px 3px;
}
summary {
  cursor: pointer;
  color: var(--a);
}
details button {
  text-align: left;
  font-size: 13px;
}
@media (max-width: 420px) {
  .actions3 button {
    font-size: 13px;
    padding: 10px 8px;
  }
}
</style>
