import type { PraiseRecord, PraiseTone } from '../types/praise'
import { DEFAULT_PRAISE_TONE, requestPraiseMessage } from './api'
import type { ApiOptions } from './api'
import { DataOperationError } from './dataErrors'
import { getPraiseRecordByTaskId, savePraiseRecord } from './praiseRepository'
import { getTask, listTaskActivitiesByTaskId } from './taskRepository'

export type GeneratePraiseParams = {
  taskId: string
  /** 子タスクなら親タスクの名前（API に渡し、記録にも残す） */
  parentTitle?: string | null
  tone?: PraiseTone
  api?: ApiOptions & { random?: () => number }
  now?: Date
}

/**
 * 完了したタスクの褒め言葉を生成して保存する。次のときは生成せず null を返す。
 * - タスクが無い・削除済み・未完了
 * - 初回完了ではない（完了 → 再開 → 再完了）
 * - すでに褒め記録がある
 * API が失敗したら固定リストの褒め言葉を使う（source: 'fallback'）。
 * タスクの完了は呼び出す前に確定しておくこと（この関数の結果は完了に影響しない）。
 */
export async function generatePraiseForCompletedTask(
  params: GeneratePraiseParams,
): Promise<PraiseRecord | null> {
  const task = await getTask(params.taskId)
  if (!task || task.deletedAt !== null || task.completedAt === null) return null
  const history = await listTaskActivitiesByTaskId(task.id)
  const completions = history.filter((a) => a.type === 'completed').length
  if (completions !== 1) return null
  if (await getPraiseRecordByTaskId(task.id)) return null

  const tone = params.tone ?? DEFAULT_PRAISE_TONE
  const parentTitle = params.parentTitle ?? null
  const { message, source } = await requestPraiseMessage(
    { taskTitle: task.title, parentTitle, tone },
    params.api,
  )
  try {
    const { record, created } = await savePraiseRecord(
      {
        taskId: task.id,
        taskTitleSnapshot: task.title,
        parentTitleSnapshot: parentTitle,
        tone,
        message,
        source,
      },
      { now: params.now },
    )
    return created ? record : null
  } catch (error) {
    // 生成を待つ間にタスクが完全削除された場合は記録しない
    if (error instanceof DataOperationError && error.code === 'not_found') {
      return null
    }
    throw error
  }
}
