import { describe, expect, test } from 'bun:test'
import './setup'
import {
  isProgressPraiseMilestone,
  selectTodayRows,
  summarizeTodayProgress,
} from '../src/lib/todayRules'
import type { Task } from '../src/types/task'

const TODAY = '2026-12-02'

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

const today = { scheduledStartDate: TODAY, scheduledEndDate: TODAY }

describe('selectTodayRows', () => {
  test('予定が今日の親は行になり、詳細には日付に関係なくすべての子を並べる', () => {
    const tasks = [
      task({ id: 'p', ...today }),
      task({ id: 'c1', parentId: 'p', sortOrder: 0 }),
      task({ id: 'c2', parentId: 'p', sortOrder: 1, ...today }),
    ]
    const rows = selectTodayRows(tasks, TODAY)
    expect(rows.map((r) => r.task.id)).toEqual(['p']) // 子 c2 は二重に出さない
    expect(rows[0].parent).toBeNull()
    expect(rows[0].children.map((c) => c.id)).toEqual(['c1', 'c2'])
  })

  test('親が今日に無い子は単独の行になり、親タスクを持つ', () => {
    const tasks = [
      task({
        id: 'p',
        scheduledStartDate: '2026-12-10',
        scheduledEndDate: '2026-12-10',
      }),
      task({ id: 'c', parentId: 'p', deadlineDate: TODAY }),
    ]
    const rows = selectTodayRows(tasks, TODAY)
    expect(rows.map((r) => r.task.id)).toEqual(['c'])
    expect(rows[0].parent?.id).toBe('p')
    expect(rows[0].children).toEqual([])
  })

  test('期間の予定・締切が今日のタスクを含め、予定も締切も無いタスクは含めない', () => {
    const tasks = [
      task({
        id: 'range',
        scheduledStartDate: '2026-11-30',
        scheduledEndDate: '2026-12-04',
      }),
      task({ id: 'deadline', deadlineDate: TODAY }),
      task({ id: 'none' }),
      task({ id: 'tomorrow', deadlineDate: '2026-12-03' }),
    ]
    // 作成日時・並び順が同じなので id 順になる
    expect(selectTodayRows(tasks, TODAY).map((r) => r.task.id)).toEqual([
      'deadline',
      'range',
    ])
  })
})

describe('isProgressPraiseMilestone', () => {
  test('進捗率が 20% の区切りを越えたら節目', () => {
    expect(
      isProgressPraiseMilestone(
        { rawPercent: 0, completedSteps: 0 },
        { rawPercent: 10, completedSteps: 1 },
      ),
    ).toBe(false)
    expect(
      isProgressPraiseMilestone(
        { rawPercent: 10, completedSteps: 1 },
        { rawPercent: 20, completedSteps: 2 },
      ),
    ).toBe(true)
    expect(
      isProgressPraiseMilestone(
        { rawPercent: 80, completedSteps: 4 },
        { rawPercent: 100, completedSteps: 5 },
      ),
    ).toBe(true)
  })

  test('完了ステップ数が 5 の倍数を越えたら節目', () => {
    expect(
      isProgressPraiseMilestone(
        { rawPercent: 8, completedSteps: 4 },
        { rawPercent: 10, completedSteps: 5 },
      ),
    ).toBe(true)
    expect(
      isProgressPraiseMilestone(
        { rawPercent: 10, completedSteps: 5 },
        { rawPercent: 12, completedSteps: 6 },
      ),
    ).toBe(false)
  })

  test('完了を取り消した場合・変化がない場合は節目ではない', () => {
    expect(
      isProgressPraiseMilestone(
        { rawPercent: 30, completedSteps: 2 },
        { rawPercent: 10, completedSteps: 1 },
      ),
    ).toBe(false)
    expect(
      isProgressPraiseMilestone(
        { rawPercent: 0, completedSteps: 0 },
        { rawPercent: 0, completedSteps: 0 },
      ),
    ).toBe(false)
  })
})

describe('summarizeTodayProgress', () => {
  test('親タスク単位で均等配分し、子タスクがある親の割合は子タスク間で均等分配する（親2件・一方に子5件なら子1件完了で10%）', () => {
    const children = Array.from({ length: 5 }, (_, index) =>
      task({
        id: `c${index + 1}`,
        parentId: 'p2',
        sortOrder: index,
        completedAt: index === 0 ? '2026-12-02T01:00:00.000Z' : null,
      }),
    )
    const tasks = [
      task({ id: 'p1', ...today }),
      task({ id: 'p2', ...today }),
      ...children,
    ]
    const rows = selectTodayRows(tasks, TODAY)
    const summary = summarizeTodayProgress(rows)
    expect(summary.percent).toBe(10)
    expect(summary.rawPercent).toBeCloseTo(10, 5)
    expect(summary.totalUnits).toBe(2)
    expect(summary.completedUnits).toBe(0)
    expect(summary.completedSubtasks).toBe(1)
    expect(summary.totalSubtasks).toBe(5)
    expect(summary.completedSteps).toBe(1)
  })

  test('子を持たない親の完了と子を持つ親の部分完了を合算する', () => {
    const tasks = [
      task({ id: 'p1', ...today }),
      task({
        id: 'c1',
        parentId: 'p1',
        sortOrder: 0,
        completedAt: '2026-12-02T01:00:00.000Z',
      }),
      task({ id: 'c2', parentId: 'p1', sortOrder: 1 }),
      task({
        id: 'p2',
        ...today,
        completedAt: '2026-12-02T02:00:00.000Z',
      }),
    ]
    const rows = selectTodayRows(tasks, TODAY)
    // p1 = 50% * (1/2) = 25%, p2 = 50% * 1 = 50% -> 合計 75%
    expect(summarizeTodayProgress(rows)).toMatchObject({
      percent: 75,
      totalUnits: 2,
      completedUnits: 1,
      completedSubtasks: 1,
      totalSubtasks: 2,
      completedSteps: 2,
    })
  })

  test('変更前のデータで親が完了済みでも未完了の子タスクがある場合は、子の完了割合で進捗率を計算し完了済み親数に含めない', () => {
    const tasks = [
      task({
        id: 'legacy-parent',
        ...today,
        completedAt: '2026-12-01T10:00:00.000Z',
      }),
      task({
        id: 'c1',
        parentId: 'legacy-parent',
        sortOrder: 0,
        completedAt: '2026-12-01T10:00:00.000Z',
      }),
      task({
        id: 'c2',
        parentId: 'legacy-parent',
        sortOrder: 1,
        completedAt: null,
      }),
    ]
    const rows = selectTodayRows(tasks, TODAY)
    expect(summarizeTodayProgress(rows)).toMatchObject({
      percent: 50,
      completedUnits: 0,
      totalUnits: 1,
      completedSubtasks: 1,
      totalSubtasks: 2,
    })
  })

  test('タスクが0件のときは0%', () => {
    expect(summarizeTodayProgress([])).toEqual({
      percent: 0,
      rawPercent: 0,
      completedUnits: 0,
      totalUnits: 0,
      completedSubtasks: 0,
      totalSubtasks: 0,
      completedSteps: 0,
    })
  })
})
