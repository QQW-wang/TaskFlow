import { ref, onUnmounted } from 'vue'
import { api, mobile, getVersion } from './data'

type Version = Record<string, unknown> | null
export type Conflict = {
  ordinary?: boolean
  ticket: string
  kind: 'project' | 'focus' | 'task'
  phone: Version
  pc: Version
}
export type SyncState = {
  checkError?: string
  connection?: {
    version: string
    checked: number
    schedule: boolean
    backup: boolean
    retryChoices: boolean
  }
  inspecting?: boolean
  pending?: {
    added: number
    edited: number
    removed: number
    trash: number
    task: number
    project: number
    focus: number
    checked: number
  }
  paired: boolean
  enabled?: boolean
  inviting?: boolean
  seen?: number
  version?: number
  revision?: number
  busy?: boolean
  last?: number
  account?: string
  auto?: boolean
  conflicts?: Conflict[]
  error?: string
  retryable?: boolean
}
export function useWorkspaceSync(reload: () => Promise<void>, warn: (text: string) => void) {
  const state = ref<SyncState>()
  let timer: number,
    next = 0,
    sequence = 0,
    failures = 0
  function command(action: string, value = '') {
    if (state.value?.busy) return
    next = Date.now() + 30000
    window.TaskFlowMobile.syncCommand(action, value)
    void refresh()
  }
  async function refresh(automatic = false) {
    const id = ++sequence
    const before = state.value
    const info: SyncState = mobile
      ? JSON.parse(window.TaskFlowMobile.syncStatus())
      : await api('/sync/status')
    if (id !== sequence) return
    state.value = info
    if (before && (info.version ?? info.revision ?? 0) !== getVersion()) {
      await reload()
    }
    if (!mobile) return
    if (!info.busy && before?.busy && !before.inspecting) {
      failures = info.retryable ? Math.min(failures + 1, 6) : 0
      if (failures) next = Date.now() + Math.min(300000, 15000 * 2 ** (failures - 1))
    }
    if (info.conflicts?.length && !before?.conflicts?.length)
      warn('有同步冲突，请在「跨端同步」中选择保留的版本')
    clearTimeout(timer)
    if (info.busy) timer = window.setTimeout(() => refresh(), 500)
    else if (
      automatic &&
      info.auto &&
      (!info.error || info.retryable) &&
      !info.conflicts?.length &&
      Date.now() >= next
    )
      command('run', '{}')
  }
  onUnmounted(() => clearTimeout(timer))
  return { state, command, refresh }
}
