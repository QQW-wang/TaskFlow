<script setup lang="ts">
import { ref, onUnmounted } from 'vue'
import { FolderOpen, Monitor, ShieldCheck } from '@lucide/vue'
import type { SyncState } from './sync'

const props = defineProps<{ state?: SyncState; pick: (kind: string) => Promise<string> }>()
const emit = defineEmits<{ sync: []; changed: [] }>()
type Status = {
  busy: boolean
  selected: boolean
  directory?: string
  folder: boolean
  pc: boolean
  savedFolder: number
  savedPc: number
  retry?: number
  error: string
}
const app = window.TaskFlowMobile
const read = (): Status => JSON.parse(app.backupStatus())
const status = ref(read())
const folder = ref(status.value.folder),
  pc = ref(status.value.pc)
const password = ref(''),
  again = ref(''),
  error = ref(''),
  picking = ref(false)
const editing = ref(!status.value.folder && !status.value.pc)
const timer = window.setInterval(() => {
  const before = status.value.busy
  status.value = read()
  if (before && !status.value.busy && !picking.value) {
    if (status.value.folder || status.value.pc) editing.value = false
    else editing.value = true
    emit('changed')
  }
}, 800)
onUnmounted(() => clearInterval(timer))
function when(time: number) {
  return time ? '上次成功 · ' + new Date(time).toLocaleString() : '尚无成功记录'
}
async function selectFolder() {
  error.value = ''
  picking.value = true
  try {
    await props.pick('tree')
    status.value = read()
    folder.value = true
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    picking.value = false
  }
}
function command(name: string) {
  error.value = ''
  if (name === 'enable' && password.value !== again.value) {
    error.value = '两次密码不一致'
    return
  }
  app.backupCommand(
    name,
    name === 'enable'
      ? JSON.stringify({ password: password.value, folder: folder.value, pc: pc.value })
      : '',
  )
  password.value = again.value = ''
  status.value = read()
  if (name === 'stop') folder.value = pc.value = false
  if (!status.value.busy) {
    editing.value = !status.value.folder && !status.value.pc
    emit('changed')
  }
}
</script>
<template>
  <div class="auto">
    <section>
      <h3>
        <ShieldCheck />
        {{ status.folder || status.pc ? '自动备份已开启' : '给工作数据留一份独立副本' }}
      </h3>
      <p>
        每天首次在前台使用时保存加密文件。项目、任务、回收站和专注记录会一起保存，不含 QQ
        名单和配对信息。
      </p>
    </section>
    <p v-if="status.busy" role="status">正在处理，请保持应用打开…</p>
    <template v-if="status.folder || status.pc">
      <div v-if="status.folder">
        <h3>
          <FolderOpen />
          {{ status.directory || '已授权目录' }}
        </h3>
        <small>{{ when(status.savedFolder) }}</small>
      </div>
      <div v-if="status.pc">
        <h3>
          <Monitor />
          已配对电脑 · {{ state?.account }}
        </h3>
        <small>{{ when(status.savedPc) }}</small>
      </div>
    </template>
    <p v-if="error || status.error" role="alert" class="danger">{{ error || status.error }}</p>
    <small v-if="status.error && status.retry && (status.pc || status.folder)">
      {{ new Date(status.retry).toLocaleString() }} 后将在前台重试，也可手动立即备份。
    </small>
    <form v-if="editing" @submit.prevent="command('enable')">
      <label class="inline">
        <input type="checkbox" v-model="folder" :disabled="!status.selected || status.busy" />
        手机目录或个人云盘
      </label>
      <small v-if="status.selected && status.directory">已选目录 · {{ status.directory }}</small>
      <button class="accent" type="button" :disabled="picking || status.busy" @click="selectFolder">
        <FolderOpen />
        {{ status.selected ? '重新选择目录' : '选择备份目录' }}
      </button>
      <small>
        选择系统支持的本地目录或云盘。云盘由服务商负责上传。每次新建文件，请自行清理旧副本。重新选择会暂停原目录备份。
      </small>
      <label class="inline">
        <input type="checkbox" v-model="pc" :disabled="!state?.paired || status.busy" />
        备份到已配对电脑 {{ state?.paired ? state.account : '' }}
      </label>
      <button v-if="!state?.paired" class="accent" type="button" @click="emit('sync')">
        前往配对
      </button>
      <small>电脑需运行 2.7 或更新的局域网服务。单独保留最近 7 份加密副本，不合并任务。</small>
      <label>
        自动备份密码
        <input
          type="password"
          minlength="10"
          maxlength="256"
          autocomplete="new-password"
          required
          v-model="password"
          placeholder="10 至 256 位"
        />
      </label>
      <label>
        再次输入密码
        <input type="password" autocomplete="new-password" required v-model="again" />
      </label>
      <small>
        本机会用系统密钥加密保存密码。请另行保管，重装后需要原密码。修改密码只影响新副本。
      </small>
      <button class="primary" :disabled="(!folder && !pc) || status.busy || picking">
        开启并立即备份
      </button>
    </form>
    <template v-else>
      <button class="primary" :disabled="status.busy" @click="command('now')">
        立即备份到已选位置
      </button>
      <button class="accent" :disabled="status.busy" @click="editing = true">调整位置或密码</button>
      <small>失败的位置将在前台自动重试。目录成功表示文件已写入并回读，不代表云端上传完成。</small>
    </template>
    <button
      v-if="status.selected || status.pc"
      class="danger"
      :disabled="status.busy || picking"
      @click="command('stop')"
    >
      关闭并移除本机授权
    </button>
    <small v-if="status.selected || status.pc">
      关闭将移除本机保存的备份密码与目录授权，既有副本会保留。
    </small>
  </div>
</template>
<style scoped>
.auto,
form,
section {
  overflow-wrap: anywhere;
  display: grid;
  gap: 10px;
  min-width: 0;
}
section {
  padding: 14px;
  border-radius: 14px;
  background: var(--tint);
}
h3 {
  display: flex;
  align-items: center;
  gap: 8px;
}
h3 svg {
  color: var(--a);
}
small {
  line-height: 1.6;
}
</style>
