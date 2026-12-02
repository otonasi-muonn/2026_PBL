import { useSyncExternalStore } from 'react'
import { appDataStore } from '../lib/appData'
import type { AppDataSnapshot } from '../lib/appData'

/**
 * 保存されているタスク・褒め記録などを読み取る。
 * どの画面で変更しても（別のタブで変更しても）自動で最新の内容に更新される。
 * 書き込みは lib/taskRepository.ts などの関数を使う。
 */
export function useAppData(): AppDataSnapshot {
  return useSyncExternalStore(appDataStore.subscribe, appDataStore.getSnapshot)
}
