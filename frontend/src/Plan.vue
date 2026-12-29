<script setup lang="ts">
import { computed, ref } from 'vue'
import { CalendarClock, ChevronDown, ChevronLeft, ChevronRight } from '@lucide/vue'
import { day, type Task, type Session } from './data'
import AutoPlan from './AutoPlan.vue'
import { nextOpening, type Change } from './autoplan'
import { clock, recommend, timeline, schedule } from './planner'
const automatic = ref(true)
const selected = ref<number>()
const opening = computed(() => {
  if (selected.value === undefined) return
  const row = blocks.value.find((b) => b.conflict && b.t.id === selected.value)
  if (row) return nextOpening(props.tasks, row.t, props.now)
})

const props = defineProps<{ tasks: Task[]; sessions: Session[]; now: number }>()
const emit = defineEmits<{
  edit: [Task]
  patch: [Task, Partial<Task>]
  applied: [Change[]]
  refresh: []
}>()
const budget = ref(120),
  offset = ref(0)
const date = computed(() => day(props.now, offset.value))
const plan = computed(() => recommend(props.tasks, props.now, budget.value))
const blocks = computed(() => timeline(props.tasks, date.value))
const conflicts = computed(() => blocks.value.filter((b) => b.conflict).length)
const dragging = ref<Task>()
function move(t: Task, start: string, when = date.value) {
  emit('patch', t, { planned_date: when, schedule: schedule(t, start || null) })
}
function acceptOpening(t: Task) {
  const offer = opening.value
  if (!offer || offer.t.id !== t.id) return
  move(t, clock(offer.at), offer.date)
  selected.value = undefined
}
function accept(t: Task, at: number) {
  offset.value = 0
  move(t, clock(at), day(props.now))
}
function drop(at: number) {
  if (dragging.value) move(dragging.value, clock(at))
  dragging.value = undefined
}
</script>
<template>
  <details class="plan">
    <summary>
      <CalendarClock />
      <strong>智能日程</strong>
      <span :class="{ danger: conflicts }">
        {{ offset ? date.slice(5) + ' ' : ''
        }}{{ conflicts ? conflicts + ' 项时间冲突' : blocks.length + ' 项已排期' }} ·
        {{ automatic ? '自动排程' : plan.suggestions.length + ' 条建议' }}
      </span>
      <ChevronDown />
    </summary>
    <div class="body">
      <div class="modes" style="margin-top: 14px">
        <button :aria-pressed="automatic" @click="automatic = true">自动排程</button>
        <button :aria-pressed="!automatic" @click="automatic = false">单项建议</button>
      </div>
      <AutoPlan
        v-if="automatic"
        :tasks="tasks"
        :sessions="sessions"
        :now="now"
        @edit="emit('edit', $event)"
        @applied="emit('applied', $event)"
        @refresh="emit('refresh')"
      />
      <template v-else>
        <div class="line">
          <h3>今日建议</h3>
          <label>
            可用时间
            <select v-model="budget" aria-label="可用时间">
              <option v-for="n in [15, 30, 60, 90, 120, 180, 240, 480]" :value="n">
                {{ n }} 分钟
              </option>
            </select>
          </label>
        </div>
        <small>按截止时间、优先级和进度推荐，避开已有安排。点击时间确认。</small>
        <div
          class="row"
          v-for="r in plan.suggestions"
          :key="r.t.id"
          draggable="true"
          @dragstart="dragging = r.t"
          @dragend="dragging = undefined"
        >
          <button class="info" @click="emit('edit', r.t)">
            <b>{{ r.t.title }}</b>
            <small>{{ r.reason }} · {{ r.minutes }} 分钟</small>
            <small class="danger" v-if="r.late">预计晚于截止时间</small>
          </button>
          <button class="slot" @click="accept(r.t, r.at)">
            + {{ clock(r.at) }}–{{ clock(r.end) }}
          </button>
        </div>
        <p v-if="!plan.first">今天没有待安排的任务</p>
        <p v-if="plan.remaining">
          另有 {{ plan.remaining }} 项待安排。建议时段为 08:00–22:00，最多显示 5 项。
        </p>
        <button
          v-if="!plan.suggestions.length && plan.first"
          class="info"
          @click="emit('edit', plan.first.t)"
        >
          手动安排 · {{ plan.first.t.title }}
        </button>
      </template>
      <div class="line">
        <h3>时间轴</h3>
        <div class="inline">
          <button aria-label="前一天" @click="offset--"><ChevronLeft /></button>
          <button @click="offset = 0">{{ offset === 0 ? '今天' : date.slice(5) }}</button>
          <button aria-label="后一天" @click="offset++"><ChevronRight /></button>
        </div>
      </div>
      <p v-if="!blocks.length">暂无定时任务，可在任务详情中设置计划日期和开始时间。</p>
      <div
        v-for="b in blocks"
        :key="b.t.id"
        class="row block"
        :class="{ collision: b.conflict }"
        draggable="true"
        @dragstart="dragging = b.t"
        @dragend="dragging = undefined"
      >
        <div>
          <input
            v-if="b.at >= 0"
            type="time"
            :aria-label="b.t.title + ' 开始时间'"
            :value="clock(b.at)"
            @change="move(b.t, ($event.target as HTMLInputElement).value)"
          />
          <small v-else>前一天开始</small>
          <small>至 {{ clock(b.end) }}</small>
        </div>
        <button class="info" @click="emit('edit', b.t)">
          <b>{{ b.t.title }}</b>
          <small class="danger" v-if="b.conflict">时间冲突</small>
          <small
            v-if="
              b.t.due_date &&
              Date.parse(b.t.planned_date + 'T' + b.t.schedule!.start) +
                b.t.schedule!.minutes * 60000 >
                Date.parse(b.t.due_date)
            "
            class="danger"
          >
            超过截止时间
          </small>
        </button>
        <div v-if="b.conflict" class="repair">
          <button v-if="selected !== b.t.id" class="slot" @click="selected = b.t.id">
            查找空档
          </button>
          <template v-else>
            <button v-if="opening" class="slot" @click="acceptOpening(b.t)">
              改到 {{ opening.date.slice(5) }}
              <br />
              {{ clock(opening.at) }}
              <small v-if="opening.late" class="danger">晚于截止</small>
            </button>
            <small v-else>7 天内无空档</small>
            <button @click="selected = undefined">取消</button>
          </template>
        </div>
        <button v-else-if="b.at >= 0" @click="move(b.t, clock(b.at), day(now, offset + 1))">
          推迟一天
        </button>
      </div>
      <div v-if="dragging" class="targets">
        <small>拖到整点调整时间</small>
        <div v-for="h in 16" @dragover.prevent @drop.prevent="drop((h + 6) * 60)">
          {{ h + 6 }}:00
        </div>
      </div>
      <small v-if="blocks.length">调整时间或推迟计划不会改变截止时间。</small>
    </div>
  </details>
</template>
<style scoped>
.plan {
  margin: 14px 0;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--paper);
  overflow: hidden;
}
summary,
.line,
.row {
  display: flex;
  align-items: center;
  gap: 10px;
}
summary {
  padding: 13px 16px;
  cursor: pointer;
  background: linear-gradient(110deg, var(--tint), var(--paper));
  color: var(--a);
}
summary::-webkit-details-marker {
  display: none;
}
summary span {
  margin-left: auto;
  font-size: 12px;
}
details[open] summary svg:last-child {
  transform: rotate(180deg);
}
.body {
  padding: 0 16px 14px;
}
.line {
  margin: 14px 0 6px;
  justify-content: space-between;
}
.line label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  white-space: nowrap;
}
select,
input {
  width: auto;
  padding: 5px;
  font-size: 13px;
}
.row {
  padding: 8px 0;
  border-bottom: 1px solid var(--line);
}
.info {
  display: block;
  flex: 1;
  min-width: 0;
  text-align: left;
  white-space: normal;
  overflow-wrap: anywhere;
  padding: 5px;
}
small {
  display: block;
}
.slot,
.targets div {
  background: var(--tint);
  color: var(--a);
  font-size: 12px;
  font-weight: 600;
}
.block {
  margin: 8px 0;
  padding-left: 9px;
  border-left: 3px solid var(--a);
  border-radius: 5px;
  background: var(--bg);
}
.repair {
  display: grid;
  max-width: 96px;
  text-align: center;
}
.collision {
  border-color: var(--bad);
}
.targets {
  position: fixed;
  bottom: 10%;
  left: 50%;
  transform: translateX(-50%);
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  background: var(--paper);
  gap: 6px;
  padding: 12px;
  border: 1px solid var(--line);
  z-index: 10;
}
.targets small {
  grid-column: span 4;
}
.targets div {
  padding: 9px;
}
.targets div:hover {
  outline: 2px solid var(--a);
}
p {
  font-size: 13px;
  margin: 10px 0;
}
@media (max-width: 480px) {
  summary {
    gap: 5px;
    padding: 12px 9px;
  }
  .body {
    padding: 0 9px 10px;
  }
  .row {
    gap: 3px;
  }
  .row button {
    padding: 6px;
    font-size: 12px;
  }
  .block {
    padding-left: 4px;
  }
  input {
    width: 94px;
  }
}
</style>
