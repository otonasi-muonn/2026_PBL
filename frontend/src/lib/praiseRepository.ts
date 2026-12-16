import type {
  PraiseRating,
  PraiseRecord,
  PraiseSource,
  PraiseTone,
} from '../types/praise'
import { DataOperationError } from './dataErrors'
import { emitDataChanged } from './dataEvents'
import { nowIso } from './dateUtils'
import { getDb, runWriteTransaction } from './db'
import { createId } from './id'
import type { ClockOptions } from './taskRepository'

// 褒め記録の読み書き。1 つのタスクにつき 1 件（再生成時は同じタスクの記録を更新する）。

/** 褒め言葉の最大文字数（バックエンドの API と同じ） */
export const PRAISE_MESSAGE_MAX_LENGTH = 200

export type NewPraiseRecordInput = {
  taskId: string
  taskTitleSnapshot: string
  parentTitleSnapshot: string | null
  tone: PraiseTone
  message: string
  source: PraiseSource
}

/** タスクの褒め記録を返す（無ければ undefined） */
export async function getPraiseRecordByTaskId(
  taskId: string,
): Promise<PraiseRecord | undefined> {
  const db = await getDb()
  return db.getFromIndex('praiseRecords', 'byTaskId', taskId)
}

/** すべての褒め記録を返す */
export async function listPraiseRecords(): Promise<PraiseRecord[]> {
  const db = await getDb()
  return db.getAll('praiseRecords')
}

/**
 * 褒め記録を保存する。同じタスクの記録がすでにあれば保存せず、既存の記録を返す（created: false）。
 * タスクが完全削除されていた場合は、本文だけが端末に残らないよう保存しない（エラー）。
 */
export async function savePraiseRecord(
  input: NewPraiseRecordInput,
  options: ClockOptions = {},
): Promise<{ record: PraiseRecord; created: boolean }> {
  const message = input.message.trim()
  if (message.length === 0 || message.length > PRAISE_MESSAGE_MAX_LENGTH) {
    throw new DataOperationError(
      'invalid',
      `褒め言葉は1〜${PRAISE_MESSAGE_MAX_LENGTH}文字にしてください`,
    )
  }
  const timestamp = nowIso(options.now)
  const result = await runWriteTransaction(
    ['tasks', 'praiseRecords'],
    async (tx) => {
      const task = await tx.objectStore('tasks').get(input.taskId)
      if (!task) {
        throw new DataOperationError('not_found', 'タスクが見つかりません')
      }
      const store = tx.objectStore('praiseRecords')
      const existing = await store.index('byTaskId').get(input.taskId)
      if (existing) return { record: existing, created: false }
      const record: PraiseRecord = {
        id: createId(),
        taskId: input.taskId,
        taskTitleSnapshot: input.taskTitleSnapshot,
        parentTitleSnapshot: input.parentTitleSnapshot,
        tone: input.tone,
        message,
        source: input.source,
        createdAt: timestamp,
        rating: null,
        ratedAt: null,
      }
      await store.add(record)
      return { record, created: true }
    },
  )
  if (result.created) emitDataChanged()
  return result
}

/**
 * 現在完了している有効なタスクに対して褒め記録を新規保存、または未評価の既存記録を新しい ID で置き換える。
 * - API 応答待ちの間にタスクが削除・未完了へ戻された場合や、別の完了操作（completedAt 不一致）に変わっていた場合は保存せず null を返す。
 * - すでに評価済み（rating !== null）の褒め記録がある場合は、既存評価を消失させないため上書きせず null を返す。
 * - 未評価の既存記録を置き換える際は旧レコードを削除して新しい ID を採番し、古いメッセージへの評価が新メッセージに誤登録されるのを防ぐ。
 */
export async function upsertPraiseRecordForCompletedTask(
  input: NewPraiseRecordInput & { expectedCompletedAt?: string },
  options: ClockOptions = {},
): Promise<PraiseRecord | null> {
  const message = input.message.trim()
  if (message.length === 0 || message.length > PRAISE_MESSAGE_MAX_LENGTH) {
    throw new DataOperationError(
      'invalid',
      `褒め言葉は1〜${PRAISE_MESSAGE_MAX_LENGTH}文字にしてください`,
    )
  }
  const timestamp = nowIso(options.now)
  const record = await runWriteTransaction(
    ['tasks', 'praiseRecords'],
    async (tx) => {
      const task = await tx.objectStore('tasks').get(input.taskId)
      if (!task || task.deletedAt !== null || task.completedAt === null) {
        return null
      }
      if (
        input.expectedCompletedAt !== undefined &&
        task.completedAt !== input.expectedCompletedAt
      ) {
        return null
      }
      const store = tx.objectStore('praiseRecords')
      const existing = await store.index('byTaskId').get(input.taskId)
      if (existing) {
        if (existing.rating !== null) return null
        await store.delete(existing.id)
      }
      const next: PraiseRecord = {
        id: createId(),
        taskId: input.taskId,
        taskTitleSnapshot: input.taskTitleSnapshot,
        parentTitleSnapshot: input.parentTitleSnapshot,
        tone: input.tone,
        message,
        source: input.source,
        createdAt: timestamp,
        rating: null,
        ratedAt: null,
      }
      await store.add(next)
      return next
    },
  )
  if (record) emitDataChanged()
  return record
}

/** 褒め言葉への評価を保存する（最後に選んだものを残す。null で評価を取り消す） */
export async function ratePraiseRecord(
  id: string,
  rating: PraiseRating | null,
  options: ClockOptions = {},
): Promise<PraiseRecord> {
  if (rating !== null && !['bad', 'neutral', 'good'].includes(rating)) {
    throw new DataOperationError('invalid', '評価の値が正しくありません')
  }
  const timestamp = nowIso(options.now)
  const record = await runWriteTransaction(['praiseRecords'], async (tx) => {
    const store = tx.objectStore('praiseRecords')
    const current = await store.get(id)
    if (!current) {
      throw new DataOperationError(
        'not_found',
        '褒め言葉の記録が見つかりません',
      )
    }
    const next: PraiseRecord = {
      ...current,
      rating,
      ratedAt: rating === null ? null : timestamp,
    }
    await store.put(next)
    return next
  })
  emitDataChanged()
  return record
}
