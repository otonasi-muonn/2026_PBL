import { nowIso } from './dateUtils'
import { getDb, runWriteTransaction } from './db'
import { createId } from './id'
import type { ClockOptions } from './taskRepository'

// 参加者ID。初回利用時にランダムな UUID を作り、端末内（IndexedDB の meta）に保存する。
// 研究用データの書き出しで使う。匿名の ID だが、行動の日時などから個人が推測される
// 可能性はあるため、これだけで完全に匿名化されるわけではない。

const PARTICIPANT_ID_KEY = 'participantId'

/** 保存済みの参加者ID を返す（まだ無ければ null） */
export async function getParticipantId(): Promise<string | null> {
  const db = await getDb()
  const record = await db.get('meta', PARTICIPANT_ID_KEY)
  return record?.value ?? null
}

/** 参加者ID を返す。まだ無ければ作って保存する */
export async function getOrCreateParticipantId(
  options: ClockOptions = {},
): Promise<string> {
  const timestamp = nowIso(options.now)
  return runWriteTransaction(['meta'], async (tx) => {
    const store = tx.objectStore('meta')
    const existing = await store.get(PARTICIPANT_ID_KEY)
    if (existing) return existing.value
    const id = createId()
    await store.add({
      key: PARTICIPANT_ID_KEY,
      value: id,
      updatedAt: timestamp,
    })
    return id
  })
}
