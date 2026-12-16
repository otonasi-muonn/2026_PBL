import type { PraiseRecord, PraiseTone } from '../types/praise'
import { requestPraiseMessage } from './api'
import type { ApiOptions } from './api'
import {
  getPraiseRecordByTaskId,
  upsertPraiseRecordForCompletedTask,
} from './praiseRepository'
import { getPraiseTone } from './praiseTone'
import { getTask } from './taskRepository'

/**
 * 同じタスクで褒め言葉を再生成できるようになるまでの待機時間。
 * 誤操作で完了を取り消したあと本当に達成したときは再生成でき、短時間の連打では過剰生成しない。
 */
export const PRAISE_REGENERATE_COOLDOWN_MS = 30_000

const inFlightTaskIds = new Set<string>()

export type GeneratePraiseParams = {
  taskId: string
  /** この完了操作で確定した completedAt（取り消し・再完了で別の日時に変わったら古い応答を破棄する） */
  expectedCompletedAt?: string
  /** 子タスクなら親タスクの名前（API に渡し、記録にも残す） */
  parentTitle?: string | null
  tone?: PraiseTone
  api?: ApiOptions & { random?: () => number }
  now?: Date
}

/**
 * 完了したタスクの褒め言葉を生成して保存する。次のときは生成せず null を返す。
 * - タスクが無い・削除済み・未完了、または生成中に一度取り消されて別の完了操作（completedAt 不一致）に変わっていた場合
 * - すでに評価済み（rating !== null）の褒め記録がある場合（既存評価の消失防止）
 * - 同じタスクの生成処理が進行中、または前回の生成からクールダウン時間未満（連打防止）
 * API が失敗したら固定リストの褒め言葉を使う（source: 'fallback'）。
 * タスクの完了は呼び出す前に確定しておくこと（この関数の結果は完了に影響しない）。
 */
export async function generatePraiseForCompletedTask(
  params: GeneratePraiseParams,
): Promise<PraiseRecord | null> {
  if (inFlightTaskIds.has(params.taskId)) return null
  inFlightTaskIds.add(params.taskId)

  try {
    const task = await getTask(params.taskId)
    if (!task || task.deletedAt !== null || task.completedAt === null) {
      return null
    }
    const targetCompletedAt = params.expectedCompletedAt ?? task.completedAt
    if (task.completedAt !== targetCompletedAt) {
      return null
    }

    const now = params.now ?? new Date()
    const existing = await getPraiseRecordByTaskId(task.id)
    if (existing) {
      if (existing.rating !== null) return null
      const elapsed = now.getTime() - Date.parse(existing.createdAt)
      if (elapsed >= 0 && elapsed < PRAISE_REGENERATE_COOLDOWN_MS) {
        return null
      }
    }

    const tone = params.tone ?? (await getPraiseTone())
    const parentTitle = params.parentTitle ?? null
    const { message, source } = await requestPraiseMessage(
      { taskTitle: task.title, parentTitle, tone },
      params.api,
    )
    return await upsertPraiseRecordForCompletedTask(
      {
        taskId: task.id,
        expectedCompletedAt: targetCompletedAt,
        taskTitleSnapshot: task.title,
        parentTitleSnapshot: parentTitle,
        tone,
        message,
        source,
      },
      { now },
    )
  } finally {
    inFlightTaskIds.delete(params.taskId)
  }
}
