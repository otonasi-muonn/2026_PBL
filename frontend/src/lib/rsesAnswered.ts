import { emitDataChanged } from './dataEvents'
import { nowIso } from './dateUtils'
import { getDb, runWriteTransaction } from './db'
import type { ClockOptions } from './taskRepository'

// RSES-J アンケートに回答済みかどうか。回答そのものは採点 API へ送るだけで
// 端末には残らないため、初回回答の日時だけを IndexedDB の meta に保存する。
// 初回利用時（タスクも予定も無いとき）に大きく出す案内を、回答後に止めるために使う。

const RSES_ANSWERED_AT_KEY = 'rsesAnsweredAt'

/** 初回回答の日時を返す（まだ回答していなければ null） */
export async function getRsesAnsweredAt(): Promise<string | null> {
  const db = await getDb()
  const record = await db.get('meta', RSES_ANSWERED_AT_KEY)
  return record?.value ?? null
}

/**
 * 回答済みとして記録し、画面へ変更を通知する。
 * 2回目以降の回答では初回の日時を残す。
 */
export async function markRsesAnswered(
  options: ClockOptions = {},
): Promise<string> {
  const timestamp = nowIso(options.now)
  const answeredAt = await runWriteTransaction(['meta'], async (tx) => {
    const store = tx.objectStore('meta')
    const existing = await store.get(RSES_ANSWERED_AT_KEY)
    if (existing) return existing.value
    await store.add({
      key: RSES_ANSWERED_AT_KEY,
      value: timestamp,
      updatedAt: timestamp,
    })
    return timestamp
  })
  emitDataChanged()
  return answeredAt
}
