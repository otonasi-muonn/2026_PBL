import { nowIso } from './dateUtils'
import { getDb, runWriteTransaction } from './db'

// ブラウザは容量が足りないときなどに保存データを消すことがあるため、
// navigator.storage.persist() で保持を依頼する。認められるかはブラウザ次第で、
// 成功を前提にしない（失敗しても画面の動作は変えず、状態の表示と書き出しの案内に使う）。

export type StoragePersistenceStatus =
  | 'persisted' // 保持が認められている
  | 'not_persisted' // 認められていない（ブラウザが消す可能性がある）
  | 'unsupported' // ブラウザが対応していない（http の LAN 接続などを含む）

const REQUESTED_AT_KEY = 'storagePersistenceRequestedAt'

function getStorageManager(): StorageManager | null {
  if (typeof navigator === 'undefined') return null
  const storage = navigator.storage as StorageManager | undefined
  if (!storage || typeof storage.persisted !== 'function') return null
  return storage
}

/** 現在の保持の状態 */
export async function getStoragePersistenceStatus(): Promise<StoragePersistenceStatus> {
  const storage = getStorageManager()
  if (!storage) return 'unsupported'
  try {
    return (await storage.persisted()) ? 'persisted' : 'not_persisted'
  } catch {
    return 'not_persisted'
  }
}

/** 保持を依頼する（ブラウザによっては許可を求める表示が出る） */
export async function requestStoragePersistence(): Promise<StoragePersistenceStatus> {
  const storage = getStorageManager()
  if (!storage || typeof storage.persist !== 'function') return 'unsupported'
  try {
    return (await storage.persist()) ? 'persisted' : 'not_persisted'
  } catch {
    return 'not_persisted'
  }
}

/** まだ依頼したことが無ければ 1 回だけ依頼する（起動時に呼ぶ） */
export async function requestStoragePersistenceOnce(
  now: Date = new Date(),
): Promise<StoragePersistenceStatus> {
  const status = await getStoragePersistenceStatus()
  if (status !== 'not_persisted') return status
  const db = await getDb()
  if (await db.get('meta', REQUESTED_AT_KEY)) return status
  await runWriteTransaction(['meta'], async (tx) => {
    await tx.objectStore('meta').put({
      key: REQUESTED_AT_KEY,
      value: nowIso(now),
      updatedAt: nowIso(now),
    })
  })
  return requestStoragePersistence()
}
