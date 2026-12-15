import type { LocalDate, Task } from '../types/task'
import { childrenOf, findTaskById, tasksOnDate } from './taskSelectors'

// 「今日のタスク」画面のルール。今日の一覧に親・子のどちらを並べるかは仕様が未確定のため、
// データモデルには持たせず、この関数にまとめている（変えるときはここだけを直す）。

/** 今日のタスク画面の 1 行 */
export type TodayRow = {
  task: Task
  /** 子タスクの行なら、所属する親タスク（▼ の詳細に名前を表示する） */
  parent: Task | null
  /** 親タスクの行なら、その子タスク（▼ の詳細に並べる） */
  children: Task[]
}

/**
 * 今日のタスク画面に並べる行を決める（暫定のルール）。
 * - 予定期間が今日を含むか、締切が今日のタスク（親・子とも）を候補にする
 * - 親も候補に入っている子は行にせず、親の ▼ の詳細の中にだけ表示する（同じタスクを二重に出さない）
 * - 親の行の詳細には、日付に関係なくその親のすべての子を並べる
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
 * 今日のタスク画面で進捗の対象になるすべてのタスク（各行のタスク＋親行の詳細内の子タスク）。
 * selectTodayRows() は親が候補にいる子をトップ行に出さないため、同じタスクは重複しない。
 */
export function todayProgressTasks(rows: TodayRow[]): Task[] {
  const result: Task[] = []
  for (const row of rows) {
    result.push(row.task, ...row.children)
  }
  return result
}

/** 子タスクの達成も含めた今日の全体の進捗件数と進捗率（0〜100） */
export function summarizeTodayProgress(rows: TodayRow[]): {
  completed: number
  total: number
  percent: number
} {
  const targets = todayProgressTasks(rows)
  const total = targets.length
  const completed = targets.filter((task) => task.completedAt !== null).length
  const percent = total === 0 ? 0 : Math.round((completed / total) * 100)
  return { completed, total, percent }
}

/**
 * 褒め言葉を出す節目か（PR #54 の今日のタスク画面のルールをそのまま関数にしたもの）。
 * 今日の進捗が 20% の区切りを越えたとき、または完了数が 5 の倍数を越えたとき。
 */
export function isPraiseMilestone(
  completedBefore: number,
  completedAfter: number,
  total: number,
): boolean {
  if (total === 0 || completedAfter <= completedBefore) return false
  const percentBefore = (completedBefore / total) * 100
  const percentAfter = (completedAfter / total) * 100
  return (
    Math.floor(percentBefore / 20) !== Math.floor(percentAfter / 20) ||
    Math.floor(completedBefore / 5) !== Math.floor(completedAfter / 5)
  )
}
