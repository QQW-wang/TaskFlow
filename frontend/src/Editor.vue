<script setup lang="ts">
import { history as focusHistory, studySteps } from './autoplan'
import { ref, computed, onMounted } from 'vue'
import { Trash2, X, Plus, ChevronUp } from '@lucide/vue'
import {
  api,
  getVersion,
  mobile,
  states,
  levels,
  local,
  type Project,
  type Task,
  type Session,
} from './data'
const props = defineProps<{
  task: Partial<Task>
  tasks: Task[]
  sessions: Session[]
  projects: Project[]
  reminders: boolean
}>()
const emit = defineEmits<{ close: []; saved: []; remove: [id: number] }>()
const dialog = ref<HTMLDialogElement>(),
  err = ref(''),
  busy = ref(false),
  step = ref('')
const t = props.task
const start = ref(t.schedule?.start ?? '')
const minutes = ref<number | ''>(t.schedule?.minutes ?? '')
const alerts = ref([...(t.schedule?.alerts ?? [])])
const opened = getVersion()
const draft = ref({
  title: t.title ?? '',
  description: t.description ?? '',
  project_id: t.project_id ?? null,
  planned_date: t.planned_date || '',
  due_date: t.due_date ? local(t.due_date) : '',
  priority: t.priority || 'medium',
  status: t.status || 'todo',
  tags: t.tags?.join(' ') ?? '',
  subtasks: t.subtasks?.map((s) => ({ ...s })) || [],
  reminder_minutes: t.reminder_minutes ?? null,
  repeat_rule: t.repeat_rule ?? null,
})
const estimator = computed(() => focusHistory(props.tasks, props.sessions, Date.now()))
const estimate = computed(() =>
  estimator.value({
    project_id: draft.value.project_id,
    tags: draft.value.tags.split(/[\s,，#]+/).filter(Boolean),
  }),
)
const steps = computed(() => studySteps(draft.value.title))
function insertSteps() {
  if (!draft.value.subtasks.length && !step.value.trim()) {
    draft.value.subtasks = steps.value.map((title) => ({ title, done: false }))
  }
}
function add() {
  if (step.value.trim()) {
    draft.value.subtasks.push({ done: false, title: step.value.trim() })
    step.value = ''
  }
}
function remove() {
  if (opened !== getVersion()) err.value = '同步后任务已更新，请重新打开'
  else if (t.id) emit('remove', t.id)
}
async function save() {
  if (busy.value) return
  add()
  busy.value = true
  const d = draft.value
  const extra =
    d.due_date && d.reminder_minutes !== null
      ? alerts.value.filter((n) => n !== d.reminder_minutes)
      : []
  const at = (d.planned_date && start.value) || null
  try {
    await api(
      '/tasks' + (t.id ? '/' + t.id : ''),
      t.id ? 'PATCH' : 'POST',
      {
        ...d,
        schedule:
          minutes.value !== '' || at || extra.length
            ? { start: at, minutes: minutes.value === '' ? 30 : minutes.value, alerts: extra }
            : null,
        due_date: d.due_date ? new Date(d.due_date).toISOString() : null,
        reminder_minutes: d.due_date ? d.reminder_minutes : null,
        planned_date: d.planned_date || null,
        tags: [...new Set(d.tags.split(/[\s,，#]+/).filter(Boolean))],
      },
      opened,
    )
    emit('saved')
  } catch (e) {
    err.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
onMounted(() => dialog.value?.showModal())
</script>
<template>
  <dialog class="drawer" ref="dialog" @cancel.prevent="emit('close')" @click.self="emit('close')">
    <form @submit.prevent="save">
      <header>
        <h2>{{ task.id ? '任务详情' : '新建任务' }}</h2>
        <button type="button" aria-label="关闭" @click="emit('close')"><X /></button>
      </header>
      <label>
        任务标题
        <input
          v-model="draft.title"
          autofocus
          required
          maxlength="200"
          placeholder="接下来要做什么？"
        />
      </label>
      <label>
        备注
        <textarea
          v-model="draft.description"
          rows="3"
          maxlength="5000"
          placeholder="补充细节或链接"
        ></textarea>
      </label>
      <div class="pair">
        <label>
          状态
          <select v-model="draft.status">
            <option v-for="(s, k) in states" :value="k">{{ s }}</option>
          </select>
        </label>
        <label>
          优先级
          <select v-model="draft.priority">
            <option v-for="(s, k) in levels" :value="k">{{ s }}</option>
          </select>
        </label>
        <label>
          计划日期
          <input type="date" v-model="draft.planned_date" />
        </label>
        <label>
          截止时间
          <input type="datetime-local" v-model="draft.due_date" />
        </label>
        <label>
          开始时间
          <input type="time" v-model="start" :disabled="!draft.planned_date" />
        </label>
        <div>
          <label>
            预计时长（分钟）
            <input
              type="number"
              v-model.number="minutes"
              min="1"
              max="1440"
              :placeholder="start || alerts.length ? '默认 30' : '留空可自动估算'"
            />
          </label>
          <button
            type="button"
            v-if="estimate"
            class="accent"
            @click.prevent="minutes = estimate.minutes"
          >
            采用 {{ estimate.minutes }} 分钟 · {{ estimate.source }}
            {{ estimate.count }} 项专注中位数
          </button>
        </div>
        <label>
          重复
          <select v-model="draft.repeat_rule">
            <option :value="null">不重复</option>
            <option value="daily">每天</option>
            <option value="weekly">每周</option>
            <option value="monthly">每月</option>
          </select>
        </label>
        <label>
          {{ mobile ? '任务提醒' : '页面内提醒' }}
          <select :disabled="!draft.due_date" v-model="draft.reminder_minutes">
            <option :value="null">不提醒</option>
            <option
              v-for="m in new Set([0, 10, 30, 60, 1440, draft.reminder_minutes ?? 0])"
              :value="m"
            >
              {{ m ? '提前 ' + m + ' 分钟' : '到期时' }}
            </option>
          </select>
        </label>
      </div>
      <div v-if="draft.due_date && draft.reminder_minutes !== null">
        <label>
          提前分钟数（0 为到期时）
          <input
            type="number"
            required
            min="0"
            max="10080"
            step="1"
            v-model.number="draft.reminder_minutes"
          />
        </label>
        <b>追加提醒</b>
        <div class="extra-alerts">
          <button
            type="button"
            v-for="n in [1440, 60, 30, 10, 0, -15].filter((n) => n !== draft.reminder_minutes)"
            :aria-pressed="alerts.includes(n)"
            @click="alerts = alerts.includes(n) ? alerts.filter((m) => m !== n) : [...alerts, n]"
          >
            {{
              n < 0
                ? '逾期 15 分钟'
                : n === 0
                  ? '到期时'
                  : n === 1440
                    ? '提前一天'
                    : '提前 ' + n + ' 分钟'
            }}
          </button>
        </div>
      </div>
      <small v-if="mobile && draft.reminder_minutes !== null && !reminders">
        当前仅支持应用内提醒，可在「我的」中开启系统任务提醒。
      </small>
      <label>
        所属项目
        <select v-model="draft.project_id">
          <option :value="null">无项目</option>
          <option v-for="p in projects" :value="p.id">{{ p.name }}</option>
        </select>
      </label>
      <label>
        标签
        <input v-model="draft.tags" placeholder="用空格分隔，例如 学习 阅读" />
      </label>
      <b>
        子任务 · {{ draft.subtasks.filter((s) => s.done).length }} / {{ draft.subtasks.length }}
      </b>
      <button
        v-if="steps.length && !draft.subtasks.length && !step.trim()"
        type="button"
        class="accent"
        @click="insertSteps"
      >
        按标题拆成 {{ steps.length }} 步 · 可编辑
      </button>
      <div v-for="(s, i) in draft.subtasks" :key="i" class="inline">
        <input type="checkbox" v-model="s.done" aria-label="子任务完成" />
        <input v-model="s.title" required maxlength="200" aria-label="子任务内容" />
        <button
          type="button"
          v-if="i"
          aria-label="上移"
          @click="draft.subtasks.splice(i - 1, 0, ...draft.subtasks.splice(i, 1))"
        >
          <ChevronUp />
        </button>
        <button type="button" aria-label="移除子任务" @click="draft.subtasks.splice(i, 1)">
          <X />
        </button>
      </div>
      <div class="field">
        <input
          v-model="step"
          @keydown.enter.prevent="add"
          maxlength="200"
          placeholder="输入子任务后按回车"
        />
        <button type="button" @click="add" aria-label="添加子任务"><Plus /></button>
      </div>
      <small class="danger" role="alert">{{ err }}</small>
      <footer>
        <button type="button" v-if="t.id" class="danger" @click="remove">
          <Trash2 />
          移到回收站
        </button>
        <button class="primary" :disabled="busy">保存任务</button>
      </footer>
    </form>
  </dialog>
</template>
<style scoped>
.extra-alerts {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 6px;
}
.extra-alerts button {
  border: 1px solid var(--line);
  font-size: 12px;
}
.extra-alerts [aria-pressed='true'] {
  background: var(--tint);
  border-color: var(--a);
  color: var(--a);
}
</style>
