import type { LocalDate, Task } from '../types/task'
import { isDateInRange } from './dateUtils'

// 画面で使う抽出・並べ替えの純粋関数。データモデルには画面固有のルールを持たせず、ここにまとめる。

/** 予定（開始日・終了日）が設定されているか */
export function hasSchedule(task: Task): boolean {
  return task.scheduledStartDate !== null && task.scheduledEndDate !== null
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
