import { describe, expect, test } from 'bun:test'
import './setup'
import {
  childrenOf,
  compareActiveTasks,
  isTaskOnDate,
  tasksOnDate,
  topLevelTasks,
} from '../src/lib/taskSelectors'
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

describe('isTaskOnDate', () => {
  test('単一日の予定はその日だけ', () => {
    const t = task({
      id: 'single',
      scheduledStartDate: '2026-12-02',
      scheduledEndDate: '2026-12-02',
    })
    expect(isTaskOnDate(t, '2026-12-02')).toBe(true)
    expect(isTaskOnDate(t, '2026-12-03')).toBe(false)
  })

  test('期間の予定は開始日から終了日まで（両端を含む）', () => {
    const t = task({
      id: 'range',
      scheduledStartDate: '2026-11-30',
      scheduledEndDate: '2026-12-02',
    })
    expect(isTaskOnDate(t, '2026-11-29')).toBe(false)
    expect(isTaskOnDate(t, '2026-11-30')).toBe(true)
    expect(isTaskOnDate(t, '2026-12-01')).toBe(true) // 月をまたぐ
    expect(isTaskOnDate(t, '2026-12-02')).toBe(true)
    expect(isTaskOnDate(t, '2026-12-03')).toBe(false)
  })

  test('予定が無くても締切の日には出る', () => {
    const t = task({ id: 'deadline', deadlineDate: '2026-12-05' })
    expect(isTaskOnDate(t, '2026-12-05')).toBe(true)
    expect(isTaskOnDate(t, '2026-12-04')).toBe(false)
  })

  test('予定も締切も無いタスク・削除済みのタスクは出ない', () => {
    expect(isTaskOnDate(task({ id: 'none' }), '2026-12-02')).toBe(false)
    const deleted = task({
      id: 'deleted',
      scheduledStartDate: '2026-12-02',
      scheduledEndDate: '2026-12-02',
      deletedAt: '2026-12-02T00:00:00.000Z',
    })
    expect(isTaskOnDate(deleted, '2026-12-02')).toBe(false)
  })
})

describe('並べ替えと親子', () => {
  const parent = task({ id: 'p', sortOrder: 1 })
  const tasks = [
    task({
      id: 'later',
      deadlineDate: '2026-12-02',
      createdAt: '2026-12-02T00:00:00.000Z',
    }),
    task({ id: 'earlier', deadlineDate: '2026-12-02' }),
    parent,
    task({ id: 'p0', sortOrder: 0 }),
    task({ id: 'c1', parentId: 'p', sortOrder: 1 }),
    task({ id: 'c0', parentId: 'p', sortOrder: 0 }),
    task({
      id: 'c-deleted',
      parentId: 'p',
      sortOrder: 2,
      deletedAt: '2026-12-02T00:00:00.000Z',
    }),
  ]

  test('その日のタスクは作成が古い順', () => {
    expect(tasksOnDate(tasks, '2026-12-02').map((t) => t.id)).toEqual([
      'earlier',
      'later',
    ])
  })

  test('子は削除済みを除いて並び順で返す', () => {
    expect(childrenOf(tasks, 'p').map((t) => t.id)).toEqual(['c0', 'c1'])
  })

  test('親（最上位）だけを並び順で返す', () => {
    // sortOrder が同じなら作成が古い順（さらに同じなら id 順）
    expect(topLevelTasks(tasks).map((t) => t.id)).toEqual([
      'earlier',
      'p0',
      'later',
      'p',
    ])
  })

  test('画面表示順は未完了が先・優先度順・締切が近い順になる', () => {
    const list = [
      task({
        id: 'done-hi',
        priority: 'highest',
        deadlineDate: '2026-12-01',
        completedAt: '2026-12-02T00:00:00.000Z',
      }),
      task({ id: 'normal-no-dl', sortOrder: 0 }),
      task({ id: 'normal-late-dl', deadlineDate: '2026-12-10', sortOrder: 1 }),
      task({ id: 'normal-soon-dl', deadlineDate: '2026-12-03', sortOrder: 2 }),
      task({
        id: 'lowest-soon',
        priority: 'lowest',
        deadlineDate: '2026-12-01',
      }),
      task({ id: 'highest', priority: 'highest', deadlineDate: '2026-12-20' }),
    ]
    expect([...list].sort(compareActiveTasks).map((t) => t.id)).toEqual([
      'highest',
      'normal-soon-dl',
      'normal-late-dl',
      'normal-no-dl',
      'lowest-soon',
      'done-hi',
    ])
  })
})
