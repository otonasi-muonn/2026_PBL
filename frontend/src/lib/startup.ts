import { getOrCreateParticipantId } from './participant'
import { requestStoragePersistenceOnce } from './storagePersistence'
import { purgeExpiredDeletedData } from './taskRepository'

/**
 * 以前の「今日のタスク」画面（PR #54）が localStorage に保存していたダミーデータのキー。
 * 研究用データにモックデータを混ぜないため、IndexedDB へは移さずに消す。
 */
const LEGACY_MOCK_STORAGE_KEY = 'pbl.todayTasks.v1'

function removeLegacyMockData(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(LEGACY_MOCK_STORAGE_KEY)
    }
  } catch {
    // localStorage が使えない設定では何もしない
  }
}

/**
 * 起動時に 1 回だけ行う処理（lib/appData.ts の最初の読み込みで呼ぶ）。
 * - 参加者ID が無ければ作る（初回利用時）
 * - 保持期間を過ぎた論理削除済みデータを物理削除する
 * - 以前の画面が localStorage に残したダミーデータを消す
 * - ブラウザに保存データの保持を 1 回だけ依頼する（結果は待たない・成功を前提にしない）
 */
export async function initializeAppData(): Promise<void> {
  await getOrCreateParticipantId()
  try {
    await purgeExpiredDeletedData()
  } catch (error) {
    // 物理削除に失敗しても、画面の表示は続ける（次回の起動で再び試す）
    console.error('期限切れデータの物理削除に失敗しました', error)
  }
  removeLegacyMockData()
  void requestStoragePersistenceOnce().catch(() => undefined)
}
