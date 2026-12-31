<script setup lang="ts">
import { ref, computed } from 'vue'
import {
  List,
  Columns3,
  CalendarDays,
  Grid2X2,
  CalendarClock,
  Search,
  Plus,
  Check,
  Sun,
  Trash2,
  RotateCcw,
  ArrowRight,
  Repeat,
  Flag,
  ChevronLeft,
  ChevronRight,
  ListChecks,
  Filter,
  Inbox,
} from '@lucide/vue'
import {
  api,
  day,
  due,
  local,
  parse,
  levels,
  states,
  type Project,
  type Task,
  type Session,
  type State,
} from './data'
import Scenery from './Scenery.vue'
const props = defineProps<{
  tasks: Task[]
  allTasks?: Task[]
  sessions?: Session[]
  projects: Project[]
  now: number
  loading: boolean
  view: string
  title: string
  project: number | null
}>()
const emit = defineEmits<{
  edit: [Partial<Task>, (() => void)?]
  save: []
  patch: [Task, Partial<Task>]
  error: [unknown]
  remove: [number]
  restore: [number]
  purge: [number]
}>()
const modes = [
  { icon: List, name: '列表' },
  { icon: Columns3, name: '看板' },
  { icon: CalendarDays, name: '日历' },
  { icon: Grid2X2, name: '四象限' },
]
const mode = ref(0),
  quick = ref(''),
  search = ref(''),
  priority = ref(''),
  status = ref(''),
  tag = ref(''),
  filter = ref(false),
  busy = ref(false)
const today = computed(() => day(props.now)),
  trash = computed(() => props.view === '回收站')
const done = computed(() => props.tasks.filter((t) => t.status === 'done').length)
const isToday = computed(() => props.view === '今天' && !props.project)
const scope = computed(() =>
  mode.value === 2 && isToday.value && props.allTasks ? props.allTasks : props.tasks,
)
const options = computed(() => [...new Set(scope.value.flatMap((t) => t.tags))])
const focusMinutes = computed(() =>
  (props.sessions ?? []).reduce(
    (sum, s) => (day(s.finished_at) === today.value ? sum + s.minutes : sum),
    0,
  ),
)
const open = computed(() => props.tasks.filter((t) => t.status !== 'done'))
const overdue = computed(() => open.value.filter(late).length)
const nextEvent = computed(() => {
  let next: { task: Task; time: string; kind: string } | undefined
  const current = local(new Date(props.now).toISOString()).slice(11)
  for (const task of open.value) {
    const events = [
      [task.planned_date === today.value ? task.schedule?.start : null, '开始'],
      [task.due_date && due(task) === today.value ? local(task.due_date).slice(11) : null, '截止'],
    ] as const
    for (const [time, kind] of events)
      if (time && time >= current && (!next || time < next.time)) next = { task, time, kind }
  }
  return next
})
const rank = (t: Task) => t.sort_order || -t.id
const query = computed(() => search.value.trim().toLowerCase())
const filtered = computed(() =>
  scope.value
    .filter(
      (t) =>
        (!priority.value || priority.value === t.priority) &&
        (!status.value || status.value === t.status) &&
        (!tag.value || t.tags.includes(tag.value)) &&
        (!query.value ||
          [t.title, t.description, ...t.tags].join(' ').toLowerCase().includes(query.value)),
    )
    .sort((a, b) => rank(a) - rank(b) || b.id - a.id),
)
const late = (t: Task) => t.status !== 'done' && !!t.due_date && Date.parse(t.due_date) < props.now
const groups = computed(() => {
  const headings =
    mode.value === 1
      ? Object.values(states)
      : trash.value
        ? ['已删除']
        : ['已逾期', '待处理', '已完成']
  return headings
    .map((name, i) => ({
      name,
      state: Object.keys(states)[i] as State,
      items: filtered.value.filter((t) =>
        mode.value === 1
          ? states[t.status] === name
          : trash.value || i === (t.status === 'done' ? 2 : late(t) ? 0 : 1),
      ),
    }))
    .filter((g) => mode.value === 1 || g.items.length)
})
const draft = computed(() => parse(quick.value, props.now))
async function add() {
  const original = quick.value
  const { review, ...d } = parse(original)
  if (!d.title || busy.value) return
  const plan =
    mode.value === 2
      ? cursor.value
      : props.view === '今天'
        ? today.value
        : ['明天', '未来七天'].includes(props.view)
          ? day(props.now, 1)
          : null
  const data = { ...d, planned_date: d.planned_date || plan, project_id: props.project }
  if (review) {
    emit('edit', data, () => {
      if (quick.value === original) quick.value = ''
    })
    return
  }
  busy.value = true
  try {
    await api('/tasks', 'POST', data)
    if (quick.value === original) quick.value = ''
    emit('save')
  } catch (e) {
    emit('error', e)
  } finally {
    busy.value = false
  }
}
const weekly = ref(false)
const cursor = ref(day(props.now))
const moving = ref<number | null>(null)
const first = computed(() => {
  const date = new Date(cursor.value + 'T12:00:00')
  if (!weekly.value) date.setDate(1)
  return date
})
function shift(amount: number) {
  const date = new Date(first.value)
  if (weekly.value) date.setDate(date.getDate() + 7 * amount)
  else date.setMonth(date.getMonth() + amount)
  cursor.value = day(date)
}
function selectDay(date: string) {
  const task = filtered.value.find((t) => t.id === moving.value && t.status !== 'done')
  moving.value = null
  cursor.value = date
  if (task && date !== task.planned_date) emit('patch', task, { planned_date: date })
}
function dropDay(date: string) {
  if (!drag || drag.status === 'done') return
  moving.value = drag.id
  drag = undefined
  selectDay(date)
}
function showMode(index: number) {
  moving.value = null
  mode.value = index
}
const quadrants = computed(() => {
  const boxes = ['重要且紧急', '重要不紧急', '紧急不重要', '不紧急不重要'].map((name) => ({
    name,
    items: [] as Task[],
  }))
  for (const t of filtered.value) {
    if (t.status === 'done') continue
    const urgent = t.due_date && due(t) <= today.value
    boxes[(t.priority === 'high' ? 0 : 2) + (urgent ? 0 : 1)].items.push(t)
  }
  return boxes
})
const days = computed(() => {
  const buckets = new Map<string, Task[]>()
  const cells = Array.from({ length: weekly.value ? 7 : 42 }, (_, i) => {
    const date = day(first.value, i - ((first.value.getDay() + 6) % 7))
    const items: Task[] = []
    buckets.set(date, items)
    return { date, items }
  })
  for (const task of filtered.value) {
    const deadline = due(task)
    if (task.planned_date) buckets.get(task.planned_date)?.push(task)
    if (deadline && deadline !== task.planned_date) buckets.get(deadline)?.push(task)
  }
  return cells
})
const agenda = computed(() => {
  const selected = days.value.find((d) => d.date === cursor.value)
  return (selected?.items ?? [])
    .map((t) => {
      const planned = t.planned_date === cursor.value
      const deadline = t.due_date && due(t) === cursor.value ? local(t.due_date).slice(11) : ''
      const time = planned ? t.schedule?.start : null
      return { t, time: time || deadline || '', planned, deadline }
    })
    .sort((a, b) => (a.time || '99').localeCompare(b.time || '99'))
})
function statusChange(t: Task, status: State) {
  emit('patch', t, { status })
}
let drag: Task | undefined
function start(e: DragEvent, t: Task) {
  drag = t
  e.dataTransfer?.setData('text/plain', String(t.id))
}
function drop(state: State, items: Task[], target?: Task) {
  if (!drag || drag === target || trash.value) return
  const list = items.filter((t) => t !== drag),
    i = target ? list.indexOf(target) : list.length
  const order =
    i === 0
      ? (list.length ? rank(list[0]) : 0) - 1
      : i === list.length
        ? rank(list[i - 1]) + 1
        : (rank(list[i - 1]) + rank(list[i])) / 2
  emit('patch', drag, {
    status: mode.value === 1 ? state : drag.status,
    sort_order: order || 0.0001,
  })
  drag = undefined
}
const displayDate = (iso: string) =>
  local(iso)
    .replace('T', ' ')
    .replace(today.value, '今天')
    .replace(/^\d{4}-/, '')
</script>
<template>
  <div class="content">
    <div class="banner">
      <Scenery />
      <div>
        <small>
          {{
            new Date(now).toLocaleDateString('zh-CN', {
              month: 'long',
              day: 'numeric',
              weekday: 'long',
            })
          }}
        </small>
        <h1>{{ title }}</h1>
        <div class="inline" v-if="!trash">
          <span>已完成 {{ done }} / {{ tasks.length }} 项</span>
          <progress :max="tasks.length || 1" :value="done" />
        </div>
        <small v-else>共 {{ tasks.length }} 项 · 可随时恢复</small>
      </div>
    </div>
    <section v-if="isToday" class="pulse" :class="{ quiet: !nextEvent }" aria-label="今日概览">
      <div>
        <small>待处理</small>
        <b>{{ open.length }}</b>
      </div>
      <div>
        <small>已逾期</small>
        <b :class="{ danger: overdue }">{{ overdue }}</b>
      </div>
      <div>
        <small>专注分钟</small>
        <b>{{ focusMinutes }}</b>
      </div>
      <button v-if="nextEvent" @click="emit('edit', nextEvent.task)">
        <CalendarClock />
        <span>
          <small>下一项 · {{ nextEvent.time }} {{ nextEvent.kind }}</small>
          <strong>{{ nextEvent.task.title }}</strong>
        </span>
        <ChevronRight />
      </button>
    </section>
    <slot />
    <div class="bar">
      <div v-if="!trash" class="modes">
        <button
          v-for="(m, i) in view === '已完成' ? modes.slice(0, 3) : modes"
          :aria-pressed="mode === i"
          @click="showMode(i)"
        >
          <component :is="m.icon" />
          {{ m.name }}
        </button>
      </div>
      <label class="field">
        <Search />
        <input id="search" type="search" v-model="search" placeholder="搜索任务  /" />
      </label>
      <button
        @click="filter = !filter"
        :class="{ accent: filter || priority || tag || status }"
        aria-label="筛选"
      >
        <Filter />
        <span class="desktop">筛选</span>
      </button>
    </div>
    <div v-if="filter" class="filters">
      <select aria-label="优先级" v-model="priority">
        <option value="">全部优先级</option>
        <option v-for="(name, key) in levels" :value="key">{{ name }}优先级</option>
      </select>
      <select aria-label="状态" v-model="status">
        <option value="">全部状态</option>
        <option v-for="(name, key) in states" :value="key">{{ name }}</option>
      </select>
      <select aria-label="标签" v-model="tag">
        <option value="">全部标签</option>
        <option v-for="n in options">{{ n }}</option>
      </select>
      <button @click="priority = status = tag = search = ''">清空</button>
    </div>
    <form class="field quick" v-if="!trash && view !== '已完成'" @submit.prevent="add">
      <Plus />
      <input
        maxlength="200"
        v-model="quick"
        placeholder="添加任务，试试「下周一下午三点读书 预计45分钟」"
      />
      <button :disabled="!quick.trim() || busy">
        {{ draft.review ? '确认识别' : '添加' }}
        <ArrowRight />
      </button>
    </form>
    <section v-if="mode === 2" class="datebook enter">
      <header>
        <h2 v-if="weekly">{{ days[0].date.slice(5) }} 至 {{ days[6].date.slice(5) }}</h2>
        <h2 v-else>{{ first.getFullYear() }}年{{ first.getMonth() + 1 }}月</h2>
        <div class="modes">
          <button :aria-pressed="!weekly" @click="weekly = false">月视图</button>
          <button :aria-pressed="weekly" @click="weekly = true">周视图</button>
        </div>
      </header>
      <header>
        <small>{{ isToday ? '全部任务' : title }} · 计划和截止</small>
        <div class="inline">
          <button :aria-label="weekly ? '上周' : '上月'" @click="shift(-1)"><ChevronLeft /></button>
          <button @click="cursor = today">{{ weekly ? '本周' : '本月' }}</button>
          <button :aria-label="weekly ? '下周' : '下月'" @click="shift(1)"><ChevronRight /></button>
        </div>
      </header>
      <div v-if="moving !== null" class="move-tip" role="status">
        点选新的计划日，截止时间不变
        <button @click="moving = null">取消改期</button>
      </div>
      <div class="calendar" :class="{ weekly }">
        <b v-for="d in '一二三四五六日'">{{ d }}</b>
        <section
          v-for="d in days"
          :key="d.date"
          :class="{
            selected: d.date === cursor,
            other: !weekly && d.date.slice(0, 7) !== day(first).slice(0, 7),
          }"
          @dragover.prevent
          @drop.prevent="dropDay(d.date)"
        >
          <button
            class="daypick"
            :aria-label="d.date + ' · ' + d.items.length + ' 项'"
            :aria-current="d.date === today ? 'date' : undefined"
            :aria-pressed="cursor === d.date"
            @click="selectDay(d.date)"
          >
            <span>{{ Number(d.date.slice(-2)) }}</span>
            <small v-if="d.items.length">{{ d.items.length }}</small>
          </button>
          <template v-if="!weekly">
            <button
              class="event"
              v-for="t in d.items.slice(0, 2)"
              :key="t.id"
              :draggable="t.status !== 'done'"
              @dragstart="start($event, t)"
              @dragend="drag = undefined"
              :class="{ strike: t.status === 'done' }"
              :title="t.title"
              @click="moving !== null ? selectDay(d.date) : emit('edit', t)"
            >
              {{ due(t) === d.date ? '截 · ' : '' }}{{ t.title }}
            </button>
          </template>
        </section>
      </div>
      <header>
        <h3>{{ cursor.replaceAll('-', ' / ') }} · {{ agenda.length }} 项</h3>
        <button
          class="accent"
          @click="emit('edit', { planned_date: cursor })"
          :disabled="moving !== null"
          :aria-label="'新建 ' + cursor"
        >
          <Plus />
          新建任务
        </button>
      </header>
      <p v-if="!agenda.length">这一天没有安排</p>
      <article
        class="agenda-row"
        v-for="row in agenda"
        :key="row.t.id"
        :draggable="row.t.status !== 'done'"
        @dragstart="start($event, row.t)"
        @dragend="drag = undefined"
      >
        <button class="detail" @click="emit('edit', row.t)">
          <b>{{ row.time || '全天' }}</b>
          <span>
            <strong :class="{ strike: row.t.status === 'done' }">{{ row.t.title }}</strong>
            <small>
              {{ row.planned ? '计划' : '' }}{{ row.planned && row.deadline ? ' · ' : ''
              }}{{ row.deadline ? row.deadline + ' 截止' : '' }}
            </small>
          </span>
        </button>
        <button
          v-if="row.t.status !== 'done'"
          :aria-pressed="moving === row.t.id"
          @click="moving = moving === row.t.id ? null : row.t.id"
        >
          {{ moving === row.t.id ? '取消' : '改期' }}
        </button>
      </article>
      <details v-if="filtered.some((t) => !t.planned_date && !t.due_date)">
        <summary>未安排日期</summary>
        <article
          class="agenda-row"
          v-for="t in filtered.filter((t) => !t.planned_date && !t.due_date)"
          :key="t.id"
        >
          <button class="detail" @click="emit('edit', t)">{{ t.title }}</button>
          <button
            v-if="t.status !== 'done'"
            class="accent"
            @click="emit('patch', t, { planned_date: cursor })"
          >
            安排到 {{ cursor.slice(5) }}
          </button>
        </article>
      </details>
    </section>
    <section v-else-if="mode === 3" class="enter">
      <p class="logic">仅显示未完成任务。高优先级为重要，今天或更早截止为紧急。</p>
      <div class="quadrants">
        <article v-for="box in quadrants" :key="box.name">
          <h3>
            {{ box.name }}
            <small>{{ box.items.length }}</small>
          </h3>
          <small v-if="!box.items.length">暂无任务</small>
          <div v-for="t in box.items" :key="t.id">
            <button
              class="round"
              :aria-label="'完成' + t.title"
              @click="statusChange(t, 'done')"
            ></button>
            <button class="detail" @click="emit('edit', t)">
              <span>
                <strong>{{ t.title }}</strong>
                <small :class="{ danger: late(t) }">
                  {{
                    t.due_date
                      ? displayDate(t.due_date) + ' 截止'
                      : t.planned_date
                        ? '计划 ' + t.planned_date.slice(5)
                        : '未排期'
                  }}
                </small>
              </span>
            </button>
          </div>
        </article>
      </div>
    </section>
    <div v-else-if="!filtered.length" class="empty">
      <Inbox />
      <h2>
        {{
          loading
            ? '加载中…'
            : tasks.length
              ? '没有符合条件的任务'
              : trash
                ? '回收站是空的'
                : view === '已完成'
                  ? '完成的任务会出现在这里'
                  : '这里还没有任务'
        }}
      </h2>
      <button class="accent" v-if="tasks.length" @click="priority = status = tag = search = ''">
        清除筛选
      </button>
      <button v-else-if="!trash && view !== '已完成' && !loading" @click="emit('edit', {})">
        <Plus />
        创建任务
      </button>
    </div>
    <div v-else class="enter" :key="mode" :class="{ board: mode === 1 }">
      <section
        class="group"
        v-for="g in groups"
        :key="g.name"
        @dragover.prevent
        @drop.prevent="drop(g.state, g.items)"
      >
        <h3 :class="{ danger: g.name === '已逾期' }">
          {{ g.name }}
          <small>{{ g.items.length }}</small>
        </h3>
        <article
          class="task"
          v-for="t in g.items"
          :key="t.id"
          :draggable="!trash"
          @dragstart="start($event, t)"
          @dragend="drag = undefined"
          @dragover.prevent
          @drop.stop.prevent="drop(g.state, g.items, t)"
        >
          <button
            v-if="!trash"
            class="round"
            :class="t.status"
            :aria-label="(t.status === 'done' ? '取消完成' : '完成') + t.title"
            @click="statusChange(t, t.status === 'done' ? t.previous_status : 'done')"
          >
            <Check v-if="t.status === 'done'" />
          </button>
          <button class="summary" :disabled="trash" @click="emit('edit', t)">
            <strong :class="{ strike: t.status === 'done' }">{{ t.title }}</strong>
            <span class="meta">
              <span v-if="t.status === 'in_progress' && !mode" class="accent">进行中</span>
              <span v-if="t.project_id">
                {{ projects.find((p) => p.id === t.project_id)?.name }}
              </span>
              <span v-for="n in t.tags">#{{ n }}</span>
              <span v-if="t.subtasks.length">
                <ListChecks />
                {{ t.subtasks.filter((s) => s.done).length }}/{{ t.subtasks.length }}
              </span>
              <Repeat v-if="t.repeat_rule" />
              <span v-if="t.schedule?.start" class="accent">
                {{ t.schedule.start }} 开始 · {{ t.schedule.minutes }} 分钟
              </span>
              <span v-if="t.planned_date && t.planned_date !== today">
                计划 {{ t.planned_date.slice(5) }}
              </span>
              <span :class="{ danger: late(t) }" v-if="t.due_date">
                {{ displayDate(t.due_date) }} 截止
              </span>
            </span>
          </button>
          <template v-if="trash">
            <button class="accent" @click="emit('restore', t.id)">
              <RotateCcw />
              恢复
            </button>
            <button class="danger" aria-label="彻底删除" @click="emit('purge', t.id)">
              <Trash2 />
            </button>
          </template>
          <div v-else class="actions">
            <Flag :class="t.priority" :aria-label="levels[t.priority] + '优先级'" />
            <button
              v-if="t.status !== 'done' && (t.planned_date === today || due(t) !== today)"
              :class="{ accent: t.planned_date === today }"
              :title="t.planned_date === today ? '移除今日计划' : '计划今天处理'"
              :aria-label="t.planned_date === today ? '移除今日计划' : '加入今天'"
              @click="emit('patch', t, { planned_date: t.planned_date === today ? null : today })"
            >
              <Sun />
            </button>
            <button aria-label="移到回收站" @click="emit('remove', t.id)"><Trash2 /></button>
          </div>
        </article>
      </section>
    </div>
  </div>
</template>
