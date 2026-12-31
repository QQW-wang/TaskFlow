<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted, watchEffect } from 'vue'
import {
  Sun,
  CalendarDays,
  Inbox,
  Layers,
  Trash2,
  ChartNoAxesColumn,
  Timer,
  Plus,
  CheckCheck,
  X,
  Settings2,
  LogOut,
  PanelLeft,
  Menu,
  CheckCircle2,
  CalendarClock,
  PenLine,
  Undo2,
  OctagonAlert,
  MessagesSquare,
  RefreshCw,
  ShieldCheck,
} from '@lucide/vue'
import {
  api,
  setVersion,
  getVersion,
  day,
  due,
  collect,
  mobile,
  token,
  signout,
  type User,
  type Task,
  type Project,
  type Session,
} from './data'
import Auth from './Auth.vue'
import Editor from './Editor.vue'
import Workspace from './Workspace.vue'
import Plan from './Plan.vue'
import type { Change } from './autoplan'
import QQInbox from './QQInbox.vue'
import Insights from './Insights.vue'
import SyncPanel from './SyncPanel.vue'
import SafetyPanel from './SafetyPanel.vue'
import { nextTick } from 'vue'
import { useWorkspaceSync } from './sync'
import { reminderQueue } from './reminders'

const nav = [
  { name: '今天', icon: Sun },
  { name: '明天', icon: CalendarClock },
  { name: '未来七天', icon: CalendarDays },
  { name: '收集箱', icon: Inbox },
  { name: '全部任务', icon: Layers },
  { name: '已完成', icon: CheckCircle2 },
]
const tools = [
  { name: '智能收件箱', icon: MessagesSquare },
  { name: '专注', icon: Timer },
  { name: '统计', icon: ChartNoAxesColumn },
  { name: '回收站', icon: Trash2 },
]
const user = ref<User>(),
  pending = ref(mobile || !!token()),
  tasks = ref<Task[]>([]),
  projects = ref<Project[]>([]),
  sessions = ref<Session[]>([])
const view = ref('今天'),
  project = ref<number | null>(null),
  editing = ref<Partial<Task>>(),
  menu = ref(false),
  fold = ref(false)
const palettes = [
  ['iris', '鸢尾紫', '#5c51cf'],
  ['ocean', '海蓝', '#1761ba'],
  ['pine', '松绿', '#087361'],
  ['berry', '莓红', '#ae385e'],
  ['amber', '琥珀', '#a04f13'],
]
const accent = ref(palettes.find(([id]) => id === localStorage.getItem('tf-accent'))?.[0] ?? 'iris')
const theme = ref(localStorage.getItem('tf-theme') || 'auto'),
  modal = ref<HTMLDialogElement>(),
  panel = ref('')
const form = ref({ name: '', color: '#7965ee', id: 0 }),
  err = ref(''),
  message = ref(''),
  undo = ref<() => void>()
const now = ref(Date.now()),
  today = computed(() => day(now.value)),
  loading = ref(false)
const current = computed(() => projects.value.find((p) => p.id === project.value))
const active = computed(() => tasks.value.filter((t) => !t.deleted_at))
const showingTool = computed(
  () => !project.value && ['统计', '专注', '智能收件箱'].includes(view.value),
)
const title = computed(() => current.value?.name || view.value)
let timer: number,
  toast: number,
  request = 0
watchEffect(() => {
  document.documentElement.dataset.accent = accent.value
  localStorage.setItem('tf-accent', accent.value)
  document.documentElement.dataset.theme = theme.value
  localStorage.setItem('tf-theme', theme.value)
})
function navigate(name: string, id: number | null = null) {
  if (modal.value?.open) modal.value.close()
  view.value = name
  project.value = id
  menu.value = false
  if (mobile) window.scrollTo(0, 0)
}
function belongs(t: Task, name: string) {
  if (t.deleted_at) return name === '回收站'
  const d = due(t),
    p = t.planned_date,
    start = today.value,
    tomorrow = day(now.value, 1)
  switch (name) {
    case '今天':
      return (
        p === start ||
        d === start ||
        !!(t.status !== 'done' && ((d && d < start) || (p && p < start))) ||
        !!(t.completed_at && day(t.completed_at) === start)
      )
    case '明天':
      return d === tomorrow || p === tomorrow
    case '未来七天':
      return [p, d].some((x) => x && x >= tomorrow && x <= day(now.value, 7))
    case '收集箱':
      return !t.project_id && !p && !d
    case '已完成':
      return t.status === 'done'
    case '全部任务':
      return true
    default:
      return false
  }
}
const visible = computed(() =>
  tasks.value.filter((t) =>
    project.value ? !t.deleted_at && t.project_id === project.value : belongs(t, view.value),
  ),
)
function count(n: string) {
  return tasks.value.filter((t) => belongs(t, n) && (t.status !== 'done' || n === '已完成')).length
}
function notify(text: string, action?: () => void) {
  message.value = text
  undo.value = action && guard(action)
  clearTimeout(toast)
  toast = window.setTimeout(() => (message.value = ''), action ? 7000 : 5000)
}
function warn(e: unknown) {
  notify(e instanceof Error ? e.message : String(e))
}
function guard(action: () => void) {
  const expected = getVersion()
  return () => {
    if (expected !== getVersion()) return warn('同步后记录已更新，请重新检查')
    action()
  }
}
async function reload() {
  const rev = ++request
  const baseline = connection.value?.version ?? connection.value?.revision ?? 0
  loading.value = true
  try {
    const [a, b, p, f] = await Promise.all([
      mobile ? api<Task[]>('/tasks') : collect(),
      mobile ? [] : collect(true),
      api<Project[]>('/projects'),
      api<Session[]>('/focus'),
    ])
    if (request === rev) {
      tasks.value = a.concat(b)
      projects.value = p
      sessions.value = f
      setVersion(baseline)
      if (project.value && !p.some((item) => item.id === project.value)) {
        project.value = null
        view.value = '全部任务'
      }
    }
  } catch (e) {
    warn(e)
  } finally {
    if (request === rev) loading.value = false
  }
}
async function login(u: User) {
  user.value = u
  await refresh().catch(warn)
  void sync()
  await reload()
  tick()
}
async function mutate(
  path: string,
  method: string,
  data: unknown,
  msg: string,
  action?: () => void,
) {
  try {
    await api(path, method, data)
    editing.value = undefined
    notify(msg, action)
    await reload()
  } catch (e) {
    warn(e)
  }
}
function restore(id: number) {
  return mutate('/tasks/' + id + '/restore', 'POST', undefined, '任务已恢复')
}
function remove(id: number) {
  return mutate('/tasks/' + id, 'DELETE', undefined, '已移到回收站', () => restore(id))
}
async function applied(reverse: Change[]) {
  await reload()
  notify('已安排 ' + reverse.length + ' 项任务', async () => {
    try {
      await api('/tasks/plan', 'POST', { changes: reverse })
      notify('已撤销本批排程')
    } catch (e) {
      warn(e)
    }
    await reload()
  })
}
function patch(t: Task, data: Partial<Task>) {
  if (data.planned_date === null && t.schedule?.start)
    data = { ...data, schedule: { ...t.schedule, start: null } }
  const undoData = Object.fromEntries(Object.keys(data).map((k) => [k, t[k as keyof Task] ?? null]))
  const again = data.status === 'done' && t.repeat_rule
  return mutate(
    '/tasks/' + t.id,
    'PATCH',
    data,
    again ? '已完成，下一期会保留' : '已更新任务',
    () => mutate('/tasks/' + t.id, 'PATCH', undoData, '已撤销'),
  )
}
let clearQuick: (() => void) | undefined
function openEditor(seed: Partial<Task> = {}, onSaved?: () => void) {
  clearQuick = onSaved
  const p =
    view.value === '今天'
      ? today.value
      : ['明天', '未来七天'].includes(view.value)
        ? day(now.value, 1)
        : null
  editing.value = { planned_date: p, project_id: project.value, ...seed }
}
function saved() {
  if (editing.value) clearQuick?.()
  clearQuick = undefined
  editing.value = undefined
  notify('任务已保存')
  reload()
}
let opened = 0
function show(which: string, p?: Project) {
  opened = getVersion()
  panel.value = which
  menu.value = false
  err.value = ''
  form.value = p ? { ...p } : { name: '', color: '#7965ee', id: 0 }
  modal.value?.showModal()
}
let confirmFn: () => void
function confirm(msg: string, fn: () => void) {
  confirmFn = guard(fn)
  show(msg)
}
async function saveProject() {
  const { name, color, id } = form.value
  try {
    const p = await api<Project>(
      id ? '/projects/' + id : '/projects',
      id ? 'PUT' : 'POST',
      {
        name,
        color,
      },
      opened,
    )
    modal.value?.close()
    await reload()
    navigate('项目', p.id)
  } catch (e) {
    err.value = (e as Error).message
  }
}
function deleteProject() {
  if (opened !== getVersion()) {
    err.value = '同步后项目已更新，请重新打开'
    return
  }
  const id = project.value
  confirm('移除项目？任务会保留在全部任务中。', () => {
    navigate('全部任务')
    mutate('/projects/' + id, 'DELETE', null, '项目已移除')
  })
}
function keyboard(e: KeyboardEvent) {
  if (
    !user.value ||
    editing.value ||
    modal.value?.open ||
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName)
  )
    return
  if (e.key === 'Escape') menu.value = false
  if (e.key.toLowerCase() === 'n') {
    e.preventDefault()
    openEditor()
  }
  if (e.key === '/') {
    e.preventDefault()
    document.querySelector<HTMLInputElement>('#search')?.focus()
  }
}
const dueNow = reminderQueue(() => sessionStorage)
function tick() {
  now.value = Date.now()
  if (!user.value || loading.value || (mobile && reminders.value)) return
  const system = !mobile && 'Notification' in window && Notification.permission === 'granted'
  if ((!system && document.hidden) || (message.value && undo.value)) return
  const due = dueNow(active.value, now.value)
  if (!due.length) return
  const first = due[0]
  const label =
    due.length > 1 ? due.length + ' 项任务提醒' : first.overdue ? '逾期提醒' : '任务提醒'
  const names = due.slice(0, 3).map(({ task }) => {
    const letters = [...task.title]
    return letters.length > 32 ? letters.slice(0, 32).join('') + '…' : task.title
  })
  const text = label + ' · ' + names.join('、') + (due.length > 3 ? ' 等' : '')
  notify(text)
  if (system) {
    try {
      new Notification('TaskFlow', { body: text })
    } catch {}
  }
}
function enable() {
  if (!('Notification' in window)) {
    err.value = '当前浏览器仅支持页内提醒'
    return
  }
  Notification.requestPermission().then(
    (r) => (err.value = r === 'granted' ? '已开启浏览器通知' : '仍使用页内提醒'),
  )
}
const reminders = ref(mobile && window.TaskFlowMobile.remindersEnabled())
const overdue = ref(mobile ? window.TaskFlowMobile.overdueInterval() : 0)
function saveOverdueInterval() {
  window.TaskFlowMobile.setOverdueInterval(overdue.value)
}
function manageReminders() {
  window.TaskFlowMobile.manageReminders()
}
const badges = ref(0)
const inboxVersion = ref('')
const inbox = ref<InstanceType<typeof QQInbox>>()
async function diagnoseListener() {
  navigate('智能收件箱')
  await nextTick()
  inbox.value?.settingsTab()
}
let backedUp = '',
  nextCheck = 0
const recoveryHint = ref(mobile && !localStorage.getItem('tf-recovery-seen'))
const backupFailed = ref(false)
function dismissRecovery() {
  recoveryHint.value = false
  localStorage.setItem('tf-recovery-seen', '1')
}
async function maintenance() {
  const current = day()
  if (Date.now() < nextCheck) return
  nextCheck = Date.now() + 60000
  if (mobile) window.TaskFlowMobile.retryListener?.()
  if (mobile) window.TaskFlowMobile.backupCommand('check', '')
  if (backedUp !== current) {
    try {
      await api('/backups/save?daily=true', 'POST')
      backedUp = current
    } catch {
      warn('每日备份失败，请检查存储空间，稍后会重试')
    }
  }
}
const { state: connection, command, refresh } = useWorkspaceSync(reload, warn)
let syncTimer: number,
  syncing = false
async function sync() {
  if (!user.value || document.hidden || syncing) return
  syncing = true
  try {
    await maintenance()
    if (mobile) {
      const status = JSON.parse(window.TaskFlowMobile.backupStatus())
      backupFailed.value = !!((status.pc || status.folder) && status.error && !status.busy)
    }
    const data = await api<Record<string, number[]>>('/qq/summary')
    badges.value = data.pending?.[0] || 0
    const version = JSON.stringify(data)
    if (inboxVersion.value && version !== inboxVersion.value) await reload()
    inboxVersion.value = version
    await refresh(!editing.value && !modal.value?.open)
  } catch {
    /* Temporary network failure. Retry while the page is visible. */
  } finally {
    syncing = false
  }
}
function back() {
  if (editing.value) editing.value = undefined
  else if (modal.value?.open) modal.value.close()
  else if (menu.value) menu.value = false
  else if (view.value !== '今天') navigate('今天')
  else return false
  return true
}
function shortcut() {
  if (pending.value) return
  const action = window.TaskFlowMobile.takeShortcut?.()
  if (!action || editing.value || modal.value?.open) return
  if (action === 'focus') navigate('专注')
  if (action === 'add' || action === 'today') navigate('今天')
  if (action === 'add') openEditor()
  if (action.startsWith('task/')) {
    const target = active.value.find((t) => t.id === Number(action.slice(5)))
    if (target) openEditor(target)
    else notify('任务已移除')
  }
}
function resume() {
  const hadNative = reminders.value
  reminders.value = window.TaskFlowMobile.remindersEnabled()
  void sync().then(async () => {
    if (hadNative && !reminders.value) await reload()
    tick()
    shortcut()
  })
}
function visibleAgain() {
  if (document.hidden) return
  void sync().then(tick)
}
onMounted(async () => {
  syncTimer = window.setInterval(sync, 5000)
  document.addEventListener('visibilitychange', visibleAgain)
  document.addEventListener('keydown', keyboard)
  timer = window.setInterval(tick, 15000)
  if (mobile) {
    window.taskFlowBack = back
    window.addEventListener('taskflow-resume', resume)
    await login({ id: 1, username: '本机空间', email: '支持离线使用' })
    pending.value = false
    shortcut()
  } else if (token())
    try {
      await login(await api<User>('/users/me'))
    } catch (e) {
      warn(e)
    } finally {
      pending.value = false
    }
})
onUnmounted(() => {
  delete window.taskFlowBack
  window.removeEventListener('taskflow-resume', resume)
  clearInterval(syncTimer)
  document.removeEventListener('visibilitychange', visibleAgain)
  clearInterval(timer)
  clearTimeout(toast)
  document.removeEventListener('keydown', keyboard)
})
</script>
<template>
  <div v-if="pending" class="center">正在打开工作空间…</div>
  <Auth v-else-if="!user" @login="login" />
  <div v-else class="shell" :class="{ menu, fold, standalone: mobile }">
    <button v-if="menu" class="shade" aria-label="关闭菜单" @click="menu = false"></button>
    <aside>
      <header>
        <strong class="brand">
          <CheckCheck />
          TaskFlow
        </strong>
        <button class="desktop" aria-label="折叠导航" @click="fold = true"><PanelLeft /></button>
        <button class="mobile" @click="menu = false"><X /></button>
      </header>
      <nav>
        <small>我的日程</small>
        <button v-for="n in nav" :class="{ chosen: view === n.name }" @click="navigate(n.name)">
          <component :is="n.icon" />
          {{ n.name }}
          <span>{{ count(n.name) || '' }}</span>
        </button>
        <small>
          项目
          <button aria-label="新建项目" @click="show('项目')"><Plus /></button>
        </small>
        <button v-if="!projects.length" @click="show('项目')">
          <Plus />
          添加项目
        </button>
        <button
          v-for="p in projects"
          :class="{ chosen: p.id === project }"
          @click="navigate('项目', p.id)"
        >
          <i :style="{ background: p.color }"></i>
          {{ p.name }}
        </button>
        <small>工具</small>
        <button v-for="n in tools" :class="{ chosen: view === n.name }" @click="navigate(n.name)">
          <component :is="n.icon" />
          {{ n.name }}
          <span v-if="n.name === '智能收件箱' && badges">{{ badges }}</span>
        </button>
        <button @click="show('跨端同步')">
          <RefreshCw />
          跨端同步
          <span v-if="connection?.conflicts?.length">待处理</span>
          <span v-else-if="connection?.error">请检查</span>
        </button>
        <button @click="show('数据安全中心')">
          <ShieldCheck />
          数据安全中心
        </button>
      </nav>
      <button class="account" @click="show('个人设置')">
        <b>{{ user.username[0].toUpperCase() }}</b>
        <span>{{ user.username }}</span>
        <Settings2 />
      </button>
    </aside>
    <main class="work">
      <header class="top">
        <button class="mobile" aria-label="菜单" @click="menu = true"><Menu /></button>
        <button v-if="fold" class="desktop" @click="fold = false" aria-label="展开导航">
          <PanelLeft />
        </button>
        <b>{{ title }}</b>
        <button v-if="current" aria-label="编辑项目" @click="show('项目', current)">
          <PenLine />
        </button>
        <button class="primary" @click="openEditor()">
          <Plus />
          新建任务
          <kbd>N</kbd>
        </button>
      </header>
      <Insights
        v-show="showingTool && view !== '智能收件箱'"
        :mode="view"
        :tasks="active"
        :sessions="sessions"
        :now="now"
        :user="user.id"
        @refresh="reload"
        @notify="notify"
      />
      <QQInbox
        ref="inbox"
        v-if="view === '智能收件箱'"
        :version="inboxVersion"
        :tasks="tasks"
        @refresh="sync"
        @notify="notify"
        @edit="openEditor"
      />
      <Workspace
        v-if="!showingTool"
        :key="view + '-' + project"
        :view="view"
        :title="title"
        :project="project"
        :projects="projects"
        :tasks="visible"
        :all-tasks="active"
        :sessions="sessions"
        :now="now"
        :loading="loading"
        @edit="openEditor"
        @patch="patch"
        @save="saved"
        @restore="restore"
        @remove="remove"
        @error="warn"
        @purge="
          (id) =>
            confirm('永久删除这项任务？删除前会保留本地快照。', () =>
              mutate('/tasks/' + id + '/purge', 'DELETE', null, '已永久删除'),
            )
        "
      >
        <div
          class="recovery"
          v-if="
            recoveryHint &&
            view === '今天' &&
            !loading &&
            !tasks.length &&
            !projects.length &&
            !sessions.length
          "
        >
          <button aria-label="关闭恢复引导" @click="dismissRecovery"><X /></button>
          <h3>换手机或重新安装了？</h3>
          <p>从加密备份恢复，或连接原电脑取回已同步的数据。也可以直接新建任务。</p>
          <div class="inline">
            <button class="accent" @click="show('从备份恢复')">从备份恢复</button>
            <button @click="show('跨端同步')">连接原电脑</button>
          </div>
        </div>
        <button v-if="backupFailed && view === '今天'" class="danger" @click="show('自动备份')">
          <OctagonAlert />
          有备份未完成，查看并重试
        </button>
        <Plan
          v-if="view === '今天'"
          :tasks="active"
          :sessions="sessions"
          @applied="applied"
          @refresh="reload"
          :now="now"
          @edit="openEditor"
          @patch="patch"
        />
      </Workspace>
    </main>
    <footer class="dock">
      <button :class="{ accent: mobile && view === '今天' }" @click="navigate('今天')">
        <Sun />
        今天
      </button>
      <button :class="{ accent: mobile && view === '全部任务' }" @click="navigate('全部任务')">
        <Layers />
        全部
      </button>
      <button aria-label="新任务" class="primary" @click="openEditor()"><Plus /></button>
      <button
        v-if="mobile"
        class="inbox-link"
        :class="{ accent: view === '智能收件箱' }"
        @click="navigate('智能收件箱')"
      >
        <MessagesSquare />
        QQ 收件箱
        <b v-if="badges">{{ badges > 99 ? '99+' : badges }}</b>
      </button>
      <button v-else @click="navigate('专注')">
        <Timer />
        专注
      </button>
      <button @click="show('个人设置')">
        <Settings2 />
        我的
      </button>
    </footer>
    <Editor
      v-if="editing"
      :task="editing"
      :tasks="active"
      :sessions="sessions"
      :reminders="reminders"
      :projects="projects"
      @saved="saved"
      @close="editing = undefined"
      @remove="remove"
    />
    <dialog ref="modal" class="small-dialog" @close="panel = ''">
      <header>
        <h2>{{ panel }}</h2>
        <button aria-label="关闭" @click="modal?.close()"><X /></button>
      </header>
      <SafetyPanel
        v-if="panel === '数据安全中心' || panel === '从备份恢复' || panel === '自动备份'"
        :initial-auto="panel === '自动备份'"
        :initial-import="panel === '从备份恢复'"
        :state="connection"
        @restored="refresh().then(reload)"
        @sync="show('跨端同步')"
        @listener="diagnoseListener"
      />
      <SyncPanel
        v-else-if="panel === '跨端同步'"
        :state="connection"
        @command="command"
        @refresh="refresh()"
      />
      <template v-else-if="panel === '个人设置'">
        <p>{{ user.username }} · {{ user.email }}</p>
        <label>
          外观
          <select v-model="theme">
            <option value="auto">跟随系统</option>
            <option value="light">浅色</option>
            <option value="dark">深色</option>
          </select>
        </label>
        <div class="swatches" role="group" aria-label="主题色">
          <span>主题色 · {{ palettes.find((p) => p[0] === accent)?.[1] }}</span>
          <button
            v-for="[id, name, color] in palettes"
            :key="id"
            :aria-label="name"
            :aria-pressed="accent === id"
            :style="{ backgroundColor: color }"
            @click="accent = id"
          >
            <CheckCircle2 v-if="accent === id" />
          </button>
        </div>
        <button class="accent" @click="show('数据安全中心')">
          <ShieldCheck />
          数据安全中心
        </button>
        <button class="accent" @click="show('跨端同步')">
          <RefreshCw />
          跨端同步
        </button>
        <template v-if="mobile">
          <p>卸载或清除应用数据会删除本机记录。</p>
          <button class="accent" @click="manageReminders">
            <CalendarClock />
            {{ reminders ? '管理系统任务提醒' : '开启系统任务提醒' }}
          </button>
          <label>
            逾期追加提醒
            <select v-model="overdue" @change="saveOverdueInterval">
              <option :value="0">关闭</option>
              <option v-for="n in [15, 30, 60]" :value="n">每 {{ n }} 分钟，最多 3 次</option>
            </select>
          </label>
          <small>
            仅本机已设提醒的未完成任务。按截止时间计算，重合时只提醒一次。省电模式可能延迟投递。
          </small>
          <button class="accent" @click="navigate('智能收件箱')">
            <MessagesSquare />
            QQ 通知转任务
          </button>
          <button @click="navigate('专注')">
            <Timer />
            番茄专注
          </button>
        </template>
        <template v-else>
          <button @click="enable">开启浏览器通知（页面打开时）</button>
          <small>快捷键　N 新建任务　/ 搜索　Esc 关闭</small>
          <button class="danger" @click="signout">
            <LogOut />
            退出登录
          </button>
        </template>
      </template>
      <form v-else-if="panel === '项目'" @submit.prevent="saveProject">
        <label>
          名称
          <input required maxlength="50" v-model="form.name" placeholder="例如 学习计划" />
        </label>
        <label>
          颜色
          <input type="color" v-model="form.color" />
        </label>
        <footer>
          <button type="button" class="danger" v-if="form.id" @click="deleteProject">
            移除项目
          </button>
          <button class="primary">保存项目</button>
        </footer>
      </form>
      <footer v-else>
        <button @click="modal?.close()">取消</button>
        <button
          class="danger"
          @click="
            () => {
              modal?.close()
              confirmFn()
            }
          "
        >
          <OctagonAlert />
          确认
        </button>
      </footer>
      <small role="status">{{ err }}</small>
    </dialog>
  </div>
  <div class="toast" v-if="message" role="status">
    {{ message }}
    <button
      v-if="undo"
      @click="
        () => {
          message = ''
          undo?.()
        }
      "
    >
      <Undo2 />
      撤销
    </button>
    <button aria-label="关闭提示" @click="message = ''"><X /></button>
  </div>
</template>
<style scoped>
.recovery {
  background: var(--paper);
  border: 1px solid var(--line);
  border-radius: 15px;
  padding: 14px;
  margin-top: 14px;
}
.recovery > button {
  float: right;
}
.recovery p {
  font-size: 13px;
  margin: 5px 0 8px;
}
.recovery .inline {
  flex-wrap: wrap;
}
</style>
