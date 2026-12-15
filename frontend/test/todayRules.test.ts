import { describe, expect, test } from 'bun:test'
import './setup'
import {
  isPraiseMilestone,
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

describe('isPraiseMilestone（PR #54 のルール）', () => {
  test('進捗が 20% の区切りを越えたら節目', () => {
    expect(isPraiseMilestone(0, 1, 6)).toBe(false) // 0% → 16.7%
    expect(isPraiseMilestone(1, 2, 6)).toBe(true) // 16.7% → 33.3%
    expect(isPraiseMilestone(5, 6, 6)).toBe(true) // 83.3% → 100%
  })

  test('完了数が 5 の倍数を越えたら節目', () => {
    expect(isPraiseMilestone(4, 5, 100)).toBe(true)
    expect(isPraiseMilestone(5, 6, 100)).toBe(false)
  })

  test('完了を取り消した場合・タスクが無い場合は節目ではない', () => {
    expect(isPraiseMilestone(2, 1, 6)).toBe(false)
    expect(isPraiseMilestone(0, 1, 0)).toBe(false)
  })
})

describe('summarizeTodayProgress', () => {
  test('子タスクの完了も全体の進捗件数と進捗率に反映する', () => {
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
    expect(summarizeTodayProgress(rows)).toEqual({
      completed: 2,
      total: 4,
      percent: 50,
    })
  })

  test('タスクが0件のときは0%', () => {
    expect(summarizeTodayProgress([])).toEqual({
      completed: 0,
      total: 0,
      percent: 0,
    })
  })
})
