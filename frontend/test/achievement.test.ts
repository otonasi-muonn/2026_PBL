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
  test('達成数は実際の完了日を基準としてマイページと一致させ、予定タスクの表示も維持する', () => {
    const tasks = [
      task({
        id: 'multiday-done-on-10',
        scheduledStartDate: '2026-12-10',
        scheduledEndDate: '2026-12-12',
        completedAt: '2026-12-10T03:00:00.000Z',
      }),
      task({
        id: 'planned-10-done-on-12',
        scheduledStartDate: '2026-12-10',
        scheduledEndDate: '2026-12-10',
        completedAt: '2026-12-12T04:00:00.000Z',
      }),
      task({
        id: 'planned-10-open',
        scheduledStartDate: '2026-12-10',
        scheduledEndDate: '2026-12-10',
      }),
      task({
        id: 'unscheduled-done-on-10',
        completedAt: '2026-12-10T05:00:00.000Z',
      }),
      task({
        id: 'deleted-done',
        completedAt: '2026-12-10T06:00:00.000Z',
        deletedAt: '2026-12-10T07:00:00.000Z',
      }),
    ]

    // 12/10: 予定は3件すべて表示し、達成数は実際に12/10に完了した2件のみ（12/12完了分は含めない）
    const dec10 = summarizeDayAchievement(tasks, '2026-12-10')
    expect(dec10.plannedCount).toBe(3)
    expect(dec10.completedCount).toBe(2)
    expect(dec10.tasks.map((t) => t.id)).toEqual([
      'multiday-done-on-10',
      'planned-10-done-on-12',
      'planned-10-open',
      'unscheduled-done-on-10',
    ])

    // 12/11: 期間予定（12/10〜12/12）の表示は維持するが、当日の達成は0件のため円サイズは0
    const dec11 = summarizeDayAchievement(tasks, '2026-12-11')
    expect(dec11.plannedCount).toBe(1)
    expect(dec11.completedCount).toBe(0)
    expect(dec11.circleSizePx).toBe(0)
    expect(dec11.tasks.map((t) => t.id)).toEqual(['multiday-done-on-10'])

    // 12/12: 期間予定1件＋12/10予定で12/12に完了した1件が表示され、達成数は1件
    const dec12 = summarizeDayAchievement(tasks, '2026-12-12')
    expect(dec12.plannedCount).toBe(1)
    expect(dec12.completedCount).toBe(1)
    expect(dec12.circleSizePx).toBeGreaterThan(0)
    // 達成2件（12/10）の円面積は達成1件（12/12）の円面積より大きい
    expect(dec10.circleSizePx).toBeGreaterThan(dec12.circleSizePx)
    expect(dec12.tasks.map((t) => t.id)).toEqual([
      'multiday-done-on-10',
      'planned-10-done-on-12',
    ])

    // マイページの月別集計と日ごとの達成数が完全に一致する
    const monthly = summarizeMonthlyAchievements(tasks, 2026, 11, '2026-12-16')
    expect(monthly.days[9].completedCount).toBe(dec10.completedCount)
    expect(monthly.days[10].completedCount).toBe(dec11.completedCount)
    expect(monthly.days[11].completedCount).toBe(dec12.completedCount)
  })

  test('件数は親タスク単位で数える（親＋子4つで予定1件・完了1件）', () => {
    const parent = task({
      id: 'parent',
      scheduledStartDate: '2026-12-10',
      scheduledEndDate: '2026-12-10',
      completedAt: '2026-12-10T03:00:00.000Z',
    })
    const children = [1, 2, 3, 4].map((n) =>
      task({
        id: `child-${n}`,
        parentId: 'parent',
        scheduledStartDate: '2026-12-10',
        scheduledEndDate: '2026-12-10',
        completedAt: '2026-12-10T03:00:00.000Z',
      }),
    )
    const summary = summarizeDayAchievement([parent, ...children], '2026-12-10')
    // 一覧には親・子とも出るが、件数は今日のタスクと同じ親単位
    expect(summary.tasks).toHaveLength(5)
    expect(summary.plannedCount).toBe(1)
    expect(summary.completedCount).toBe(1)

    // マイページの月別集計も同じ親単位で一致する
    const monthly = summarizeMonthlyAchievements(
      [parent, ...children],
      2026,
      11,
      '2026-12-16',
    )
    expect(monthly.days[9].completedCount).toBe(1)
    expect(monthly.totalCompleted).toBe(1)
  })

  test('親が対象に入っていない子どうしも、同じ親なら合わせて1件', () => {
    const children = [1, 2].map((n) =>
      task({
        id: `child-${n}`,
        parentId: 'parent',
        scheduledStartDate: '2026-12-10',
        scheduledEndDate: '2026-12-10',
        completedAt: '2026-12-10T03:00:00.000Z',
      }),
    )
    const summary = summarizeDayAchievement(children, '2026-12-10')
    expect(summary.plannedCount).toBe(1)
    expect(summary.completedCount).toBe(1)
  })

  test('予定も達成もない日は 0 件・円サイズ 0', () => {
    expect(summarizeDayAchievement([], '2026-12-10')).toEqual({
      tasks: [],
      plannedCount: 0,
      completedCount: 0,
      circleSizePx: 0,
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
