import type { LocalDate, Task, TaskPriority } from '../types/task'
import { isDateInRange } from './dateUtils'

// 画面で使う抽出・並べ替えの純粋関数。データモデルには画面固有のルールを持たせず、ここにまとめる。

/** 優先度の値。機能追加前に保存されたタスクは通常（normal）として扱う */
export function priorityOf(task: Task): TaskPriority {
  return task.priority ?? 'normal'
}

/** 優先度の並び順: 最優先（0）→ 通常（1）→ 最低（2） */
function priorityRank(task: Task): number {
  const priority = priorityOf(task)
  return priority === 'highest' ? 0 : priority === 'lowest' ? 2 : 1
}

/** 締切が近い順（締切があるものを先にし、日付昇順。締切なしは後ろ） */
function compareByDeadline(a: Task, b: Task): number {
  if (a.deadlineDate === b.deadlineDate) return 0
  if (a.deadlineDate === null) return 1
  if (b.deadlineDate === null) return -1
  return a.deadlineDate < b.deadlineDate ? -1 : 1
}

/** 予定期間がその日を含むか */
export function isScheduledOn(task: Task, date: LocalDate): boolean {
  if (task.scheduledStartDate === null || task.scheduledEndDate === null) {
    return false
  }
  return isDateInRange(date, task.scheduledStartDate, task.scheduledEndDate)
}

/** 締切がその日か */
export function isDeadlineOn(task: Task, date: LocalDate): boolean {
  return task.deadlineDate === date
}

/** その日の画面に出すタスクか（論理削除済みは出さない。予定期間がその日を含むか、締切がその日） */
export function isTaskOnDate(task: Task, date: LocalDate): boolean {
  return (
    task.deletedAt === null &&
    (isScheduledOn(task, date) || isDeadlineOn(task, date))
  )
}

/** 表示順: 作成が古い順。同時に作ったものは並び順（sortOrder）の順 */
export function compareByCreation(a: Task, b: Task): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** その日のタスク（親・子とも）を表示順で返す */
export function tasksOnDate(tasks: Task[], date: LocalDate): Task[] {
  return tasks
    .filter((task) => isTaskOnDate(task, date))
    .sort(compareByCreation)
}

/** 親タスクの子（論理削除済みを除く）を並び順で返す */
export function childrenOf(tasks: Task[], parentId: string): Task[] {
  return tasks
    .filter((task) => task.parentId === parentId && task.deletedAt === null)
    .sort((a, b) => a.sortOrder - b.sortOrder || compareByCreation(a, b))
}

/** 親（最上位）のタスク（論理削除済みを除く）を並び順で返す */
export function topLevelTasks(tasks: Task[]): Task[] {
  return tasks
    .filter((task) => task.parentId === null && task.deletedAt === null)
    .sort((a, b) => a.sortOrder - b.sortOrder || compareByCreation(a, b))
}

export function findTaskById(tasks: Task[], id: string): Task | undefined {
  return tasks.find((task) => task.id === id)
}

/**
 * 今日のタスク・今週の予定・カレンダーの一覧での表示順:
 * 未完了が上 → 優先度（最優先・通常・最低）→ 締切が近い順 → 元の並び順
 */
export function compareActiveTasks(a: Task, b: Task): number {
  return (
    Number(a.completedAt !== null) - Number(b.completedAt !== null) ||
    priorityRank(a) - priorityRank(b) ||
    compareByDeadline(a, b) ||
    a.sortOrder - b.sortOrder ||
    compareByCreation(a, b)
  )
}
