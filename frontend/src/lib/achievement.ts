import type { LocalDate, Task } from '../types/task'
import {
  addDays,
  formatMonthDay,
  isoToLocalDate,
  toLocalDate,
} from './dateUtils'
import { compareByCreation, isTaskOnDate, tasksOnDate } from './taskSelectors'

// 達成量の集計（カレンダーの日別の円、およびマイページの週・月別の積み重ね表示で使う）。
// 未達成を責めるのではなく、予定の達成と予定外の当日達成の両方を積み重ねとして数える。

export type DayAchievement = {
  /** その日の予定・締切タスクと、予定外だがその日に完了したタスク */
  tasks: Task[]
  completed: number
  total: number
  /** 0〜1（total が 0 のときは 0） */
  ratio: number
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
function isCompletedOnDate(task: Task, date: LocalDate): boolean {
  return (
    task.deletedAt === null &&
    task.completedAt !== null &&
    isoToLocalDate(task.completedAt) === date
  )
}

/** カレンダーの 1 日ぶんの達成量と対象タスクを返す */
export function summarizeDayAchievement(
  tasks: Task[],
  date: LocalDate,
): DayAchievement {
  const planned = tasksOnDate(tasks, date)
  const extraCompleted = tasks
    .filter(
      (task) => !isTaskOnDate(task, date) && isCompletedOnDate(task, date),
    )
    .sort(compareByCreation)
  const all = [...planned, ...extraCompleted]
  const total = all.length
  const completed = all.filter((task) => task.completedAt !== null).length
  return {
    tasks: all,
    completed,
    total,
    ratio: total === 0 ? 0 : completed / total,
  }
}

function countCompletionsByDate(tasks: Task[]): Map<LocalDate, number> {
  const counts = new Map<LocalDate, number>()
  for (const task of tasks) {
    if (task.deletedAt !== null || task.completedAt === null) continue
    const date = isoToLocalDate(task.completedAt)
    counts.set(date, (counts.get(date) ?? 0) + 1)
  }
  return counts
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
