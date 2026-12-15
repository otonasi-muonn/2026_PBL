import { describe, expect, test } from 'bun:test'
import './setup'
import {
  summarizeDayAchievement,
  summarizeMonthlyAchievements,
  summarizeWeeklyAchievements,
} from '../src/lib/achievement'
import type { Task } from '../src/types/task'

function task(overrides: Partial<Task> & { id: string }): Task {
  return {
    parentId: null,
    title: overrides.id,
    description: '',
    scheduledStartDate: null,
    scheduledEndDate: null,
    deadlineDate: null,
    completedAt: null,
    deletedAt: null,
    origin: 'manual',
    sortOrder: 0,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  }
}

describe('summarizeDayAchievement（カレンダーの日別達成量）', () => {
  test('予定タスクの達成率と、予定外の当日完了タスクの両方を集計する', () => {
    const tasks = [
      task({
        id: 'planned-done',
        scheduledStartDate: '2026-12-10',
        scheduledEndDate: '2026-12-10',
        completedAt: '2026-12-10T03:00:00.000Z',
      }),
      task({
        id: 'planned-open',
        scheduledStartDate: '2026-12-10',
        scheduledEndDate: '2026-12-10',
      }),
      task({
        id: 'unscheduled-done-today',
        completedAt: '2026-12-10T05:00:00.000Z',
      }),
      task({
        id: 'deleted-done',
        completedAt: '2026-12-10T06:00:00.000Z',
        deletedAt: '2026-12-10T07:00:00.000Z',
      }),
    ]
    const day = summarizeDayAchievement(tasks, '2026-12-10')
    expect(day.completed).toBe(2)
    expect(day.total).toBe(3)
    expect(day.ratio).toBeCloseTo(2 / 3, 5)
    expect(day.tasks.map((t) => t.id)).toEqual([
      'planned-done',
      'planned-open',
      'unscheduled-done-today',
    ])
  })

  test('予定も達成もない日は 0 件・比率 0', () => {
    expect(summarizeDayAchievement([], '2026-12-10')).toEqual({
      tasks: [],
      completed: 0,
      total: 0,
      ratio: 0,
    })
  })
})

describe('週別・月別の達成量集計（マイページ）', () => {
  const tasks = [
    task({ id: 'a', completedAt: '2026-12-10T02:00:00.000Z' }),
    task({ id: 'b', completedAt: '2026-12-16T01:00:00.000Z' }),
    task({ id: 'c', completedAt: '2026-12-16T08:00:00.000Z' }),
    task({ id: 'nov', completedAt: '2026-11-30T10:00:00.000Z' }),
    task({
      id: 'deleted',
      completedAt: '2026-12-16T09:00:00.000Z',
      deletedAt: '2026-12-16T10:00:00.000Z',
    }),
  ]

  test('週別は今日までの直近7日間の完了数を日ごとに集計する', () => {
    const weekly = summarizeWeeklyAchievements(tasks, '2026-12-16')
    expect(weekly.days).toHaveLength(7)
    expect(weekly.days[0].date).toBe('2026-12-10')
    expect(weekly.days[0].completedCount).toBe(1)
    expect(weekly.days[6].date).toBe('2026-12-16')
    expect(weekly.days[6].completedCount).toBe(2)
    expect(weekly.days[6].isToday).toBe(true)
    expect(weekly.totalCompleted).toBe(3)
    expect(weekly.activeDays).toBe(2)
    expect(weekly.maxCount).toBe(2)
  })

  test('月別は指定した月の1日から末日までの完了数を集計する', () => {
    const dec = summarizeMonthlyAchievements(tasks, 2026, 11, '2026-12-16')
    expect(dec.days).toHaveLength(31)
    expect(dec.totalCompleted).toBe(3)
    expect(dec.activeDays).toBe(2)
    expect(dec.days[9].completedCount).toBe(1) // 12/10
    expect(dec.days[15].completedCount).toBe(2) // 12/16

    const nov = summarizeMonthlyAchievements(tasks, 2026, 10, '2026-12-16')
    expect(nov.days).toHaveLength(30)
    expect(nov.totalCompleted).toBe(1)
  })

  test('ローカル日付の境界（深夜0時台）の完了はローカル側の月・日に集計する', () => {
    const localDec1MidnightIso = new Date(2026, 11, 1, 0, 30, 0).toISOString()
    const boundaryTasks = [
      task({ id: 'dec-local-midnight', completedAt: localDec1MidnightIso }),
    ]
    const dec = summarizeMonthlyAchievements(
      boundaryTasks,
      2026,
      11,
      '2026-12-16',
    )
    const nov = summarizeMonthlyAchievements(
      boundaryTasks,
      2026,
      10,
      '2026-12-16',
    )
    expect(dec.days[0].completedCount).toBe(1)
    expect(dec.totalCompleted).toBe(1)
    expect(nov.totalCompleted).toBe(0)
  })
})
