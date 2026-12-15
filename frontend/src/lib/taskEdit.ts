import type { LocalDate, Task } from '../types/task'
import type { TaskUpdate } from './taskRepository'

// タスクの編集フォーム（名前・説明・予定・締切）の値と日付連動の純粋関数。
// 日付は入力欄の値で持ち、'' は未設定。

/** 編集できる項目 */
export type TaskEditFields = {
  title: string
  description: string
  start: string
  end: string
  deadline: string
}

/** タスクの今の値を、編集フォームの値にする */
export function editFieldsOf(task: Task): TaskEditFields {
  return {
    title: task.title,
    description: task.description,
    start: task.scheduledStartDate ?? '',
    end: task.scheduledEndDate ?? '',
    deadline: task.deadlineDate ?? '',
  }
}

/**
 * 予定の開始日を変えたときの編集フォームの値。
 * 開始日を消したら予定なし（終了日も空）にし、終了日より後にしたら終了日を開始日にそろえる。
 */
export function withEditedStart<T extends TaskEditFields>(
  fields: T,
  start: string,
): T {
  const end =
    start === ''
      ? ''
      : fields.end !== '' && fields.end < start
        ? start
        : fields.end
  return { ...fields, start, end }
}

/**
 * 編集を始めたときの値（original）と比べて、利用者が変えた項目だけを更新内容にする
 * （編集中に別のタブで変わった項目を、編集を始めたときの古い値で上書きしないため）
 */
export function changedFields(
  original: TaskEditFields,
  edited: TaskEditFields,
): TaskUpdate {
  const update: TaskUpdate = {}
  if (edited.title !== original.title) update.title = edited.title
  if (edited.description !== original.description) {
    update.description = edited.description
  }
  // 予定の開始日と終了日は組で検証するため、どちらかを変えたら両方を送る
  if (edited.start !== original.start || edited.end !== original.end) {
    update.scheduledStartDate = edited.start || null
    update.scheduledEndDate = edited.end || null
  }
  if (edited.deadline !== original.deadline) {
    update.deadlineDate = edited.deadline || null
  }
  return update
}

/**
 * 詳細パネルで予定の開始日・終了日を 1 つ変えたときの更新内容
 * （開始日と終了日の前後が逆にならないようにそろえる）
 */
export function scheduleUpdate(
  task: Task,
  field: 'start' | 'end',
  date: LocalDate | null,
): TaskUpdate {
  const start = task.scheduledStartDate
  const end = task.scheduledEndDate
  if (field === 'start') {
    if (date === null) {
      return { scheduledStartDate: null, scheduledEndDate: null }
    }
    return {
      scheduledStartDate: date,
      scheduledEndDate: end === null || end < date ? date : end,
    }
  }
  if (date === null) {
    return { scheduledStartDate: start, scheduledEndDate: start }
  }
  return {
    scheduledStartDate: start === null || start > date ? date : start,
    scheduledEndDate: date,
  }
}
