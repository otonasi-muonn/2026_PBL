import type { LocalDate, Task } from '../types/task'
import {
  addDays,
  formatMonthDay,
  isoToLocalDate,
  toLocalDate,
} from './dateUtils'
import { compareByCreation, isTaskOnDate, tasksOnDate } from './taskSelectors'

// 達成量の集計（カレンダーの日別の半透明円、およびマイページの週・月別の積み重ね表示で使う）。
// カレンダー・マイページともに「実際に完了した日（completedAt のローカル日付）」を達成量の基準とし、
// 件数は今日のタスク画面と同じ親タスク単位で数える（親とその子は合わせて1件。
// 親が対象に入っていない子どうしも、同じ親の子は合わせて1件）。
// カレンダーでは予定・締切がある日の予定確認機能も維持する。

/** 達成 1 件あたりの円の基準直径（px）。面積が達成数に比例するよう √件数 で広げる */
const BASE_CIRCLE_DIAMETER_PX = 30
const MAX_CIRCLE_DIAMETER_PX = 108

export type DayAchievement = {
  /** その日の予定・締切タスクと、予定外だがその日に完了したタスク */
  tasks: Task[]
  /** その日に予定または締切があるタスクの件数（親タスク単位。親＋子は合わせて1件） */
  plannedCount: number
  /** その日に実際に完了したタスクの件数（親タスク単位。マイページの日別達成数と同一） */
  completedCount: number
  /** 半透明の達成円の直径（px）。completedCount が 0 のときは 0（円を表示しない） */
  circleSizePx: number
}

export type DailyCompletionPoint = {
  date: LocalDate
  /** 週表示用のラベル（例: 12/16(水)） */
  label: string
  /** 月内の日（1〜31） */
  day: number
  completedCount: number
  isToday: boolean
}

export type PeriodAchievementSummary = {
  days: DailyCompletionPoint[]
  totalCompleted: number
  activeDays: number
  maxCount: number
}

/** その日に完了した（completedAt のローカル日付が一致する）有効タスクか */
export function isCompletedOnDate(task: Task, date: LocalDate): boolean {
  return (
    task.deletedAt === null &&
    task.completedAt !== null &&
    isoToLocalDate(task.completedAt) === date
  )
}

/**
 * 親タスク単位の件数。親自身とその子、または同じ親の子どうしは合わせて1件と数える
 * （今日のタスク画面の「◯件中◯件完了」と同じ単位）。
 */
function countParentUnits(tasks: Task[]): number {
  return new Set(tasks.map((task) => task.parentId ?? task.id)).size
}

/** 当日の完了件数に応じた半透明円の直径（px）。面積が完了件数に比例するよう平方根で拡大し、0 件なら 0 を返す */
export function achievementCircleSizePx(completedCount: number): number {
  if (completedCount <= 0) return 0
  return Math.min(
    MAX_CIRCLE_DIAMETER_PX,
    Math.round(BASE_CIRCLE_DIAMETER_PX * Math.sqrt(completedCount)),
  )
}

/** カレンダーの 1 日ぶんの達成量（実完了日基準）と表示対象タスクを返す */
export function summarizeDayAchievement(
  tasks: Task[],
  date: LocalDate,
): DayAchievement {
  const planned = tasksOnDate(tasks, date)
  const completedOnDay = tasks.filter((task) => isCompletedOnDate(task, date))
  const extraCompleted = completedOnDay
    .filter((task) => !isTaskOnDate(task, date))
    .sort(compareByCreation)
  const completedCount = countParentUnits(completedOnDay)
  return {
    tasks: [...planned, ...extraCompleted],
    plannedCount: countParentUnits(planned),
    completedCount,
    circleSizePx: achievementCircleSizePx(completedCount),
  }
}

function countCompletionsByDate(tasks: Task[]): Map<LocalDate, number> {
  // カレンダーの日別達成数とそろうよう、日ごとに親タスク単位で数える
  const unitsByDate = new Map<LocalDate, Set<string>>()
  for (const task of tasks) {
    if (task.deletedAt !== null || task.completedAt === null) continue
    const date = isoToLocalDate(task.completedAt)
    const units = unitsByDate.get(date) ?? new Set<string>()
    units.add(task.parentId ?? task.id)
    unitsByDate.set(date, units)
  }
  return new Map(
    [...unitsByDate.entries()].map(([date, units]) => [date, units.size]),
  )
}

function summarizePoints(
  dates: LocalDate[],
  counts: Map<LocalDate, number>,
  today: LocalDate,
): PeriodAchievementSummary {
  let totalCompleted = 0
  let activeDays = 0
  let maxCount = 0
  const days = dates.map((date): DailyCompletionPoint => {
    const completedCount = counts.get(date) ?? 0
    totalCompleted += completedCount
    if (completedCount > 0) activeDays += 1
    if (completedCount > maxCount) maxCount = completedCount
    return {
      date,
      label: formatMonthDay(date),
      day: Number(date.slice(8, 10)),
      completedCount,
      isToday: date === today,
    }
  })
  return { days, totalCompleted, activeDays, maxCount }
}

/** 直近7日間（6日前〜今日）の完了数の推移 */
export function summarizeWeeklyAchievements(
  tasks: Task[],
  today: LocalDate,
): PeriodAchievementSummary {
  const counts = countCompletionsByDate(tasks)
  const dates = Array.from({ length: 7 }, (_, index) =>
    addDays(today, index - 6),
  )
  return summarizePoints(dates, counts, today)
}

/** 指定した月（monthIndex: 0〜11）の1日〜末日までの完了数の推移 */
export function summarizeMonthlyAchievements(
  tasks: Task[],
  year: number,
  monthIndex: number,
  today: LocalDate,
): PeriodAchievementSummary {
  const counts = countCompletionsByDate(tasks)
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate()
  const dates = Array.from({ length: daysInMonth }, (_, index) =>
    toLocalDate(new Date(year, monthIndex, index + 1)),
  )
  return summarizePoints(dates, counts, today)
}
