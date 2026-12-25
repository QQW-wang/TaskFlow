<script setup lang="ts">
import { ref, computed } from 'vue'
import {
  List,
  Columns3,
  CalendarDays,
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
  type State,
} from './data'
import Scenery from './Scenery.vue'
const props = defineProps<{
  tasks: Task[]
  projects: Project[]
  now: number
  loading: boolean
  view: string
  title: string
  project: number | null
}>()
const emit = defineEmits<{
  edit: [Partial<Task>]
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
const options = computed(() => [...new Set(props.tasks.flatMap((t) => t.tags))])
const rank = (t: Task) => t.sort_order || -t.id
const filtered = computed(() =>
  props.tasks
    .filter(
      (t) =>
        (!priority.value || priority.value === t.priority) &&
        (!status.value || status.value === t.status) &&
        (!tag.value || t.tags.includes(tag.value)) &&
        [t.title, t.description, ...t.tags]
          .join(' ')
          .toLowerCase()
          .includes(search.value.trim().toLowerCase()),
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
const draft = computed(() => parse(quick.value))
async function add() {
  const d = draft.value
  if (!d.title || busy.value) return
  const plan =
    props.view === '今天'
      ? today.value
      : ['明天', '未来七天'].includes(props.view)
        ? day(props.now, 1)
        : null
  const data = { ...d, planned_date: d.planned_date || plan, project_id: props.project }
  if (d.title !== quick.value.trim()) {
    emit('edit', data)
    quick.value = ''
    return
  }
  busy.value = true
  try {
    await api('/tasks', 'POST', data)
    quick.value = ''
    emit('save')
  } catch (e) {
    emit('error', e)
  } finally {
    busy.value = false
  }
}
const month = ref(new Date(props.now).getMonth()),
  year = new Date(props.now).getFullYear()
const first = computed(() => new Date(year, month.value, 1))
const days = computed(() =>
  Array.from({ length: 42 }, (_, i) => {
    const date = day(first.value, i - ((first.value.getDay() + 6) % 7))
    return { date, items: filtered.value.filter((t) => t.planned_date === date || due(t) === date) }
  }),
)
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
    <slot />
    <div class="bar">
      <div v-if="!trash" class="modes">
        <button v-for="(m, i) in modes" :aria-pressed="mode === i" @click="mode = i">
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
        placeholder="添加任务，试试「明天下午3点读书 #学习 !高」"
      />
      <button :disabled="!quick.trim() || busy">
        {{ draft.title !== quick.trim() ? '确认识别' : '添加' }}
        <ArrowRight />
      </button>
    </form>
    <template v-if="mode === 2">
      <header>
        <h2>{{ first.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long' }) }}</h2>
        <button aria-label="上月" @click="month--"><ChevronLeft /></button>
        <button @click="month = new Date(now).getMonth()">本月</button>
        <button aria-label="下月" @click="month++"><ChevronRight /></button>
      </header>
      <p>显示当前清单的计划日和截止日</p>
      <div class="calendar">
        <b v-for="d in '一二三四五六日'">{{ d }}</b>
        <section
          v-for="d in days"
          :class="{
            selected: d.date === today,
            other: d.date.slice(0, 7) !== day(first).slice(0, 7),
          }"
        >
          <button @click="emit('edit', { planned_date: d.date })" :aria-label="'新建 ' + d.date">
            {{ Number(d.date.slice(-2)) }}
          </button>
          <button
            v-for="t in d.items"
            :class="{ strike: t.status === 'done' }"
            @click="emit('edit', t)"
            :title="t.title"
          >
            {{ due(t) === d.date ? '截 · ' : '' }}{{ t.title }}
          </button>
        </section>
      </div>
      <p v-if="filtered.some((t) => !t.planned_date && !t.due_date)">未安排日期</p>
      <button
        v-for="t in filtered.filter((t) => !t.planned_date && !t.due_date)"
        @click="emit('edit', t)"
      >
        {{ t.title }}
      </button>
    </template>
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
    <div v-else :class="{ board: mode === 1 }">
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
