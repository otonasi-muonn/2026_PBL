import type { TaskOrigin } from '../types/task'
import type { SplitCandidate } from './api'
import { createId } from './id'
import type { NewTaskInput } from './taskRepository'
import { TASK_TITLE_MAX_LENGTH } from './taskRepository'

// AI 分割の候補（保存前の下書き）。利用者が編集・削除・追加してから確定し、確定したときだけ保存する。

export type CandidateDraft = {
  /** 画面の一覧で使うキー（保存するタスクの id とは別） */
  key: string
  title: string
  description: string
  /** AI の候補なら 'ai_split'（名前を直しても変えない）、利用者が足したものは 'manual' */
  origin: TaskOrigin
}

/** AI 分割の結果を下書きにする */
export function draftsFromSplit(subtasks: SplitCandidate[]): CandidateDraft[] {
  return subtasks.map((subtask) => ({
    key: createId(),
    title: subtask.title,
    description: subtask.description,
    origin: 'ai_split',
  }))
}

/** 利用者が手動で足す空の下書き */
export function newManualDraft(): CandidateDraft {
  return { key: createId(), title: '', description: '', origin: 'manual' }
}

/** すべての下書きの名前が 1〜100 文字か */
export function areDraftsValid(drafts: CandidateDraft[]): boolean {
  return drafts.every((draft) => {
    const length = draft.title.trim().length
    return length > 0 && length <= TASK_TITLE_MAX_LENGTH
  })
}

/** 確定した下書きを、保存する子タスクの入力にする（日付は親から引き継がない） */
export function draftsToTaskInputs(drafts: CandidateDraft[]): NewTaskInput[] {
  return drafts.map((draft) => ({
    title: draft.title,
    description: draft.description,
    origin: draft.origin,
  }))
}

/**
 * 分割に失敗したときの説明。
 * forNewTask: 新しく登録するタスクなら、親タスクだけを登録できることも案内する
 */
export function splitFailureMessage(
  reason: string,
  forNewTask: boolean,
): string {
  const detail =
    reason === 'timeout'
      ? 'AIの応答に時間がかかりすぎました。'
      : 'AIで分割できませんでした。'
  return forNewTask
    ? `${detail}小タスクを手動で追加するか、親タスクだけを登録してください。`
    : `${detail}小タスクを手動で追加できます。`
}
