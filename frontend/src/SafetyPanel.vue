<script setup lang="ts">
import { ref, shallowRef, computed, onMounted, onUnmounted, watch } from 'vue'
import { ArchiveRestore, ShieldCheck, Download, Trash2 } from '@lucide/vue'
import { api, mobile } from './data'
import { compareArchive, validate, seal, unseal, csv, subset, type Archive } from './archive'
import type { SyncState } from './sync'
import AutoBackup from './AutoBackup.vue'
import { powerRows } from './device'
const props = defineProps<{ state?: SyncState; initialImport?: boolean; initialAuto?: boolean }>()
const emit = defineEmits<{ restored: []; sync: []; listener: [] }>()
type Point = { id: number; reason: string; created: number; tasks: number }
const labels: Record<string, string> = {
  upgrade: '升级前',
  phone: '手机加密副本',
  manual: '手动备份',
  daily: '每日备份',
  restore: '恢复前',
  project: '移除项目前',
  purge: '永久删除前',
  sync: '同步前',
}
const points = ref<Point[]>([]),
  busy = ref(false),
  notice = ref(''),
  error = ref(''),
  action = ref(props.initialImport ? 'import' : ''),
  copyId = ref(0),
  password = ref(''),
  again = ref(''),
  scope = ref('all'),
  mode = ref('merge'),
  confirm = ref(false),
  baseline = shallowRef<Archive>(),
  preview = shallowRef<Archive>(),
  removeId = ref(0),
  input = ref<HTMLInputElement>(),
  file = ref<File>()
const tab = ref(props.initialAuto ? '自动备份' : '备份与恢复')
let inputVersion = 0
watch(
  [action, preview, scope, mode, file, password, copyId],
  () => {
    inputVersion++
    confirm.value = false
  },
  { flush: 'sync' },
)
function checkInput(version: number) {
  if (version !== inputVersion) throw Error('恢复内容已变化，请重新预览并确认')
}
const selected = computed(() => preview.value && subset(preview.value, scope.value))
const difference = computed(
  () => baseline.value && selected.value && compareArchive(baseline.value, selected.value),
)
async function showPreview(archive: Archive, version = inputVersion) {
  checkInput(version)
  const local = await api<Archive>('/backups/current')
  checkInput(version)
  reset('preview')
  baseline.value = local
  preview.value = archive
}
function switchTab(name: string) {
  reset()
  tab.value = name
  inspect()
}
function askDelete(id: number) {
  reset('delete')
  removeId.value = id
}
function resetMode() {
  mode.value = 'merge'
  confirm.value = false
}
function reset(which = '') {
  copyId.value = 0
  action.value = which
  notice.value = error.value = password.value = again.value = ''
  preview.value = undefined
  baseline.value = undefined
  scope.value = 'all'
  mode.value = 'merge'
  confirm.value = false
  file.value = undefined
}
async function run(fn: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  notice.value = error.value = ''
  try {
    await fn()
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
async function list() {
  points.value = await api<Point[]>('/backups')
}
function native(kind: string, content = '') {
  return new Promise<string>((resolve, reject) => {
    window.taskFlowFile = (err, value) => {
      delete window.taskFlowFile
      err ? reject(Error(err)) : resolve(value)
    }
    window.TaskFlowMobile.backupFile(kind, content)
  })
}
async function saveFile(kind: string, content: string) {
  if (mobile) await native(kind, content)
  else {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(
      new Blob([content], {
        type: kind === 'csv' ? 'text/csv;charset=utf-8' : 'application/octet-stream',
      }),
    )
    a.download = 'TaskFlow-' + Date.now() + '.' + kind
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(a.href), 30000)
  }
}
async function copyText(id: number) {
  return (await api<{ encrypted: string }>('/backups/' + id)).encrypted
}
function openCopy(id: number) {
  reset('encrypted')
  copyId.value = id
}
function updateApp() {
  reset()
  void run(async () => {
    notice.value = await native('apk')
    await list()
  })
}
async function execute() {
  const version = inputVersion
  if (action.value === 'export') {
    if (password.value !== again.value) throw Error('两次密码不一致')
    const text = await seal(await api<Archive>('/backups/current'), password.value)
    await saveFile('tfbackup', text)
    reset()
    notice.value = '加密备份已导出，请妥善保存密码'
  } else if (action.value === 'csv') {
    await saveFile('csv', csv(await api<Archive>('/backups/current')))
    reset()
    notice.value = '任务表格已导出'
  } else if (action.value === 'import' || action.value === 'encrypted') {
    if (!copyId.value && !mobile && (!file.value || file.value.size > 18 * 1024 * 1024))
      throw Error('请选择不超过 18 MiB 的备份文件')
    const text = copyId.value
      ? await copyText(copyId.value)
      : mobile
        ? await native('read')
        : await file.value!.text()
    checkInput(version)
    const archive = await unseal(text, password.value)
    await showPreview(archive, version)
  } else if (action.value === 'preview' && selected.value) {
    const archive = selected.value
    const restoreMode = mode.value
    let expected: string | undefined
    if (mode.value === 'replace') {
      if (!confirm.value || !baseline.value || scope.value !== 'all') return
      confirm.value = false
      const check = await api<{ archive: Archive; baseline: string }>('/backups/baseline')
      checkInput(version)
      if (!/^[a-f0-9]{64}$/.test(check.baseline)) throw Error('无法核对当前数据，请更新应用后重试')
      const local = check.archive
      expected = check.baseline
      const diff = compareArchive(baseline.value, local)
      if (diff.added || diff.changed || diff.outside) {
        baseline.value = local
        throw Error('预览期间本机数据已变化，已刷新对比，请重新核对后确认。')
      }
    }
    let result: { changed: number }
    try {
      result = await api<{ changed: number }>('/backups/restore', 'POST', {
        mode: restoreMode,
        archive,
        baseline: expected,
      })
    } catch (e) {
      if (expected && inputVersion === version) {
        const updated = await api<Archive>('/backups/current')
        if (inputVersion === version) baseline.value = updated
      }
      throw e
    }
    const replaced = restoreMode === 'replace'
    reset()
    emit('restored')
    notice.value =
      result.changed || replaced ? '恢复完成，请检查记录和同步设置' : '没有需要补回的记录'
    await list()
  } else if (action.value === 'delete') {
    await api('/backups/' + removeId.value, 'DELETE')
    reset()
    await list()
  }
}
function view(id: number) {
  reset()
  void run(async () => {
    await showPreview(validate(await api<Archive>('/backups/' + id)))
  })
}
const diagnostics = ref<[string, string][]>([])
function windowApp() {
  window.TaskFlowMobile.openAppSettings()
}
function inspect() {
  const rows: [string, string][] = []
  if (mobile) {
    const app = window.TaskFlowMobile,
      s = JSON.parse(app.listenerStatus())
    rows.push(
      ['安卓系统', s.android || '未知'],
      ['QQ 通知使用权', s.granted === undefined ? '无法读取' : s.granted ? '已授权' : '未授权'],
      [
        '通知监听',
        s.phase === 'connected' && s.granted
          ? '已连接'
          : s.phase === 'waiting'
            ? '连接中'
            : '未连接',
      ],
      ...powerRows(s),
      ['任务通知权限', app.remindersEnabled() ? '已开启' : '未开启'],
    )
  } else
    rows.push(
      ['手机网关', props.state?.enabled ? '已开启' : '未开启'],
      [
        '浏览器通知',
        'Notification' in window && Notification.permission === 'granted' ? '已开启' : '未开启',
      ],
    )
  diagnostics.value = rows
}
let timer: number
onMounted(() => {
  void run(list)
  inspect()
  timer = window.setInterval(() => {
    if (tab.value === '设备诊断') inspect()
  }, 2000)
})
onUnmounted(() => {
  inputVersion++
  clearInterval(timer)
  delete window.taskFlowFile
})
</script>
<template>
  <div class="safety">
    <div class="modes">
      <button
        v-for="name in mobile ? ['备份与恢复', '自动备份', '设备诊断'] : ['备份与恢复', '设备诊断']"
        :disabled="busy"
        :aria-pressed="tab === name"
        @click="switchTab(name)"
      >
        {{ name }}
      </button>
    </div>
    <AutoBackup
      v-if="tab === '自动备份'"
      :state="state"
      :pick="native"
      @sync="emit('sync')"
      @changed="inspect"
    />
    <template v-else-if="tab === '设备诊断'">
      <section class="intro" v-if="mobile">
        <b>TaskFlow · 本地升级</b>
        <p>
          请先导出外部备份，再选择来源可信的新版 APK。核对新旧版本和 SHA-256
          后，点「备份并继续」创建升级前快照，再由系统确认安装。
          取消核对不会创建快照。快照只能恢复数据，不能降级应用。
        </p>
        <button class="accent" :disabled="busy" @click="updateApp">选择新版安装包</button>
      </section>
      <section class="line" v-for="[label, value] in diagnostics">
        <span>{{ label }}</span>
        <strong>{{ value }}</strong>
      </section>
      <section class="line">
        <span>跨端同步</span>
        <strong>
          {{
            state?.busy
              ? '同步中'
              : state?.conflicts?.length
                ? '待处理冲突'
                : state?.paired
                  ? '已配对'
                  : '未配对'
          }}
        </strong>
      </section>
      <small v-if="state?.last || state?.seen">
        上次联系 · {{ new Date(state.last || state.seen! * 1000).toLocaleString() }}
      </small>
      <p v-if="state?.error" class="danger">{{ state.error }}</p>
      <button v-if="mobile" class="accent" @click="emit('listener')">查看 QQ 监听与修复</button>
      <button v-if="mobile" @click="windowApp()">检查应用后台设置</button>
      <button class="accent" @click="emit('sync')">管理跨端同步</button>
      <small>诊断只显示当前状态。锁屏后能否接收通知和提醒，需要在真机上测试。</small>
    </template>
    <template v-else-if="!action">
      <section class="intro">
        <strong class="inline">
          <ShieldCheck />
          本地恢复点
        </strong>
        <p>
          每天首次使用时保留快照，保存最近 7 天。手动备份、删除或恢复前快照、同步前快照各保留最近 7
          份。
        </p>
        <small>快照与任务在同一数据库。更换设备前请另存加密文件。</small>
      </section>
      <button
        class="primary"
        :disabled="busy"
        @click="
          run(async () => {
            await api('/backups/save', 'POST')
            await list()
            notice = '已创建手动备份'
          })
        "
      >
        <ArchiveRestore />
        立即备份
      </button>
      <div class="buttons">
        <button class="accent" @click="reset('export')">
          <Download />
          加密导出
        </button>
        <button @click="reset('import')">导入备份</button>
        <button @click="reset('csv')">导出 CSV</button>
      </div>
      <h3>历史备份 · {{ points.length }}</h3>
      <small v-if="!mobile">
        已配对手机可在「自动备份」中发送加密副本。这里保留最近 7
        份，解密预览后可恢复，也可下载到手机。
      </small>
      <section v-for="p in points" :key="p.id" class="line">
        <div>
          <b>{{ labels[p.reason] }}{{ p.reason === 'phone' ? '' : ' · ' + p.tasks + ' 项任务' }}</b>
          <br />
          <small>{{ new Date(p.created).toLocaleString() }}</small>
        </div>
        <template v-if="p.reason === 'phone'">
          <button class="accent" :disabled="busy" @click="openCopy(p.id)">解密</button>
          <button
            :disabled="busy"
            @click="run(async () => saveFile('tfbackup', await copyText(p.id)))"
          >
            下载
          </button>
        </template>
        <button v-else class="accent" :disabled="busy" @click="view(p.id)">预览</button>
        <button aria-label="删除此备份" :disabled="busy" @click="askDelete(p.id)">
          <Trash2 />
        </button>
      </section>
    </template>
    <form v-else @submit.prevent="run(execute)">
      <template v-if="action === 'export' || action === 'import' || action === 'encrypted'">
        <p v-if="action === 'encrypted'">输入这份手机副本创建时的密码。预览不会修改电脑数据。</p>
        <p v-if="action === 'import' && mobile">
          选择以前导出的 .tfbackup 文件。电脑上的加密副本可先下载并传到手机。
        </p>
        <p>文件含项目、任务（含来源备注及回收站）、专注记录。不含 QQ 名单、建议或设备凭据。</p>
        <input
          v-if="action === 'import' && !mobile"
          ref="input"
          type="file"
          :disabled="busy"
          accept=".tfbackup"
          required
          @change="file = input?.files?.[0]"
        />
        <label>
          备份密码
          <input
            v-model="password"
            :disabled="busy"
            type="password"
            minlength="10"
            autocomplete="off"
            required
            placeholder="至少 10 位，遗失无法恢复"
          />
        </label>
        <label v-if="action === 'export'">
          确认密码
          <input type="password" v-model="again" :disabled="busy" required autocomplete="off" />
        </label>
      </template>
      <p v-if="action === 'csv'">
        CSV 是可用 Excel 打开的明文任务表，包含回收站和备注。请妥善保存，不能用于恢复。
      </p>
      <p v-if="action === 'delete'">永久删除这份恢复点？此操作不会删除当前任务。</p>
      <template v-if="action === 'preview' && preview && selected">
        <strong>{{ new Date(preview.created).toLocaleString() }}</strong>
        <label>
          恢复范围
          <select v-model="scope" :disabled="busy" @change="resetMode">
            <option value="all">全部工作数据</option>
            <option value="project">仅项目</option>
            <option value="task">任务及项目</option>
            <option value="focus">专注及关联任务、项目</option>
          </select>
        </label>
        <div class="intro">
          {{ selected.records.filter((r) => r.kind === 'project').length }} 个项目 ·
          {{ selected.records.filter((r) => r.kind === 'task').length }} 项任务 ·
          {{ selected.records.filter((r) => r.kind === 'focus').length }} 条专注记录
        </div>
        <div v-if="difference" role="status">
          新增 {{ difference.added }} 条 · 内容相同 {{ difference.same }} 条 ·
          {{ mode === 'merge' ? '保留本机差异' : '覆盖差异' }} {{ difference.changed }} 条
          <p v-if="mode === 'replace'" class="danger">
            将移除备份外的 {{ difference.outside }} 条本机记录。
          </p>
        </div>
        <label v-if="scope === 'all'">
          恢复方式
          <select v-model="mode" :disabled="busy" @change="confirm = false">
            <option value="merge">仅补回缺失记录</option>
            <option value="replace">完整替换当前工作数据</option>
          </select>
        </label>
        <p v-if="mode === 'merge'">相同标识的现有记录保持不变，包括回收站中的任务。</p>
        <label v-else class="inline danger">
          <input type="checkbox" v-model="confirm" required :disabled="busy" />
          确认覆盖项目、任务及专注历史，移除备份以外的记录
        </label>
        <small>
          恢复前自动创建快照。下次同步会将变更传到另一端。{{
            mobile ? '恢复后将暂停自动同步。' : ''
          }}
        </small>
      </template>
      <footer>
        <button type="button" :disabled="busy" @click="reset()">取消</button>
        <button class="primary" :disabled="busy || (mode === 'replace' && !confirm)">
          {{
            action === 'preview'
              ? '确认恢复'
              : action === 'import' || action === 'encrypted'
                ? '解密并预览'
                : action === 'delete'
                  ? '确认删除'
                  : '确认导出'
          }}
        </button>
      </footer>
    </form>
    <small v-if="busy" role="status">正在处理…</small>
    <p role="status" v-if="notice">{{ notice }}</p>
    <p class="danger" role="alert" v-if="error">{{ error }}</p>
  </div>
</template>
<style scoped>
.safety,
.intro {
  display: grid;
  gap: 12px;
  min-width: 0;
  font-size: 13px;
}
.intro {
  background: var(--tint);
  border-radius: 12px;
  padding: 14px;
  gap: 6px;
}
.line,
.buttons {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
}
.buttons {
  flex-wrap: wrap;
}
.line {
  border-bottom: 1px solid var(--line);
  padding-bottom: 8px;
}
.line div {
  margin-right: auto;
}
.safety button {
  min-height: 40px;
}
.safety .modes {
  flex-wrap: wrap;
}
.safety .modes button {
  flex: 1;
  padding: 5px;
  font-size: 12px;
  white-space: nowrap;
}
</style>
