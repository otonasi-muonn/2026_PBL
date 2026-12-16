import type { LocalDate, Task } from '../types/task'
import { childrenOf, findTaskById, tasksOnDate } from './taskSelectors'

// 「今日のタスク」画面の表示対象・進捗率配分・褒め言葉の節目ルール。

const PROGRESS_EPSILON = 1e-9

/** 今日のタスク画面の 1 行 */
export type TodayRow = {
  task: Task
  /** 子タスクの行なら、所属する親タスク（詳細に名前を表示する） */
  parent: Task | null
  /** 親タスクの行なら、その子タスク（一覧に並べる） */
  children: Task[]
}

export type TodayProgressSummary = {
  /** 画面表示用の進捗率（0〜100 の整数） */
  percent: number
  /** 丸め前の進捗率（0〜100、節目判定で使う） */
  rawPercent: number
  /** 完了に達した親単位の数 */
  completedUnits: number
  /** 親単位の総数 */
  totalUnits: number
  /** 子タスクのうち完了している数 */
  completedSubtasks: number
  /** 子タスクの総数 */
  totalSubtasks: number
  /** 完了した実行単位（子がない親の完了＋子タスクの完了）の合計数 */
  completedSteps: number
}

/**
 * 今日のタスク画面に並べる行を決める。
 * - 予定期間が今日を含むか、締切が今日のタスク（親・子とも）を候補にする
 * - 親も候補に入っている子はトップ行にせず、親の行の子リストにだけ出す（二重表示しない）
 * - 親の行には、日付に関係なくその親のすべての子を並べる
 */
export function selectTodayRows(tasks: Task[], today: LocalDate): TodayRow[] {
  const candidates = tasksOnDate(tasks, today)
  const candidateIds = new Set(candidates.map((task) => task.id))
  return candidates
    .filter(
      (task) => task.parentId === null || !candidateIds.has(task.parentId),
    )
    .map((task) => ({
      task,
      parent:
        task.parentId === null
          ? null
          : (findTaskById(tasks, task.parentId) ?? null),
      children: task.parentId === null ? childrenOf(tasks, task.id) : [],
    }))
}

/**
 * 今日のタスク画面で進捗の対象になるすべてのタスク（各行のタスク＋親行の子タスク）。
 */
export function todayProgressTasks(rows: TodayRow[]): Task[] {
  const result: Task[] = []
  for (const row of rows) {
    result.push(row.task, ...row.children)
  }
  return result
}

/**
 * 今日のタスク画面でその行が完了状態として扱われるか。
 * 子タスクを持つ親は、親自身が完了済みかつ有効な子タスクがすべて完了済みのときのみ完了とする
 * （変更前に保存された「親のみ完了・子が未完了」のデータで表示と進捗率が矛盾しないようにする）。
 */
export function isTodayRowCompleted(row: TodayRow): boolean {
  return (
    row.task.completedAt !== null &&
    row.children.every((child) => child.completedAt !== null)
  )
}

/**
 * 全体の進捗率を親タスク単位で均等配分し、子タスクがある親の割合は子タスク間で均等に分配する。
 * 例: 親タスク2件（各50%）で一方に子タスク5件がある場合、その子1件の完了で全体進捗が10%上昇する。
 */
export function summarizeTodayProgress(rows: TodayRow[]): TodayProgressSummary {
  const unitRatios: number[] = []
  const standaloneChildGroups = new Map<string, Task[]>()
  let completedUnits = 0
  let completedSubtasks = 0
  let totalSubtasks = 0
  let completedSteps = 0

  for (const row of rows) {
    if (row.task.parentId === null) {
      if (row.children.length === 0) {
        const done = row.task.completedAt !== null ? 1 : 0
        unitRatios.push(done)
        completedUnits += done
        completedSteps += done
      } else {
        const doneChildren = row.children.filter(
          (child) => child.completedAt !== null,
        ).length
        totalSubtasks += row.children.length
        completedSubtasks += doneChildren
        completedSteps += doneChildren
        unitRatios.push(doneChildren / row.children.length)
        if (
          row.task.completedAt !== null &&
          doneChildren === row.children.length
        ) {
          completedUnits += 1
        }
      }
    } else {
      const group = standaloneChildGroups.get(row.task.parentId) ?? []
      group.push(row.task)
      standaloneChildGroups.set(row.task.parentId, group)
    }
  }

  for (const children of standaloneChildGroups.values()) {
    const done = children.filter((child) => child.completedAt !== null).length
    totalSubtasks += children.length
    completedSubtasks += done
    completedSteps += done
    unitRatios.push(done / children.length)
    if (done === children.length) {
      completedUnits += 1
    }
  }

  const totalUnits = unitRatios.length
  if (totalUnits === 0) {
    return {
      percent: 0,
      rawPercent: 0,
      completedUnits: 0,
      totalUnits: 0,
      completedSubtasks: 0,
      totalSubtasks: 0,
      completedSteps: 0,
    }
  }

  const ratioSum = unitRatios.reduce((sum, r) => sum + r, 0)
  const rawPercent = (ratioSum / totalUnits) * 100

  return {
    percent: Math.round(rawPercent),
    rawPercent,
    completedUnits,
    totalUnits,
    completedSubtasks,
    totalSubtasks,
    completedSteps,
  }
}

/**
 * 褒め言葉を出す節目か。
 * 今日の進捗率が 20% の区切りを越えたとき、または完了ステップ数が 5 の倍数を越えたとき。
 */
export function isProgressPraiseMilestone(
  before: { rawPercent: number; completedSteps: number },
  after: { rawPercent: number; completedSteps: number },
): boolean {
  if (
    after.rawPercent <= before.rawPercent + PROGRESS_EPSILON &&
    after.completedSteps <= before.completedSteps
  ) {
    return false
  }
  const bucketBefore = Math.floor((before.rawPercent + PROGRESS_EPSILON) / 20)
  const bucketAfter = Math.floor((after.rawPercent + PROGRESS_EPSILON) / 20)
  return (
    bucketAfter > bucketBefore ||
    Math.floor(after.completedSteps / 5) > Math.floor(before.completedSteps / 5)
  )
}
