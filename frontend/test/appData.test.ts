import { beforeEach, describe, expect, test } from 'bun:test'
import { resetDatabase, waitFor } from './setup'
import { createAppDataStore } from '../src/lib/appData'
import type { AppDataSource } from '../src/lib/appData'
import {
  createTask,
  softDeleteTask,
  updateTask,
} from '../src/lib/taskRepository'

beforeEach(resetDatabase)

describe('画面に渡すデータのストア', () => {
  test('最初の購読で読み込み、参加者ID を用意する', async () => {
    await createTask({ title: '保存済みのタスク' })
    const store = createAppDataStore()
    expect(store.getSnapshot().status).toBe('loading')
    const stop = store.subscribe(() => undefined)
    try {
      await waitFor(() => store.getSnapshot().status === 'ready')
      const snapshot = store.getSnapshot()
      expect(snapshot.tasks.map((t) => t.title)).toEqual(['保存済みのタスク'])
      expect(snapshot.participantId).toMatch(/^[0-9a-f-]{36}$/)
    } finally {
      stop()
    }
  })

  test('登録・編集・削除が通知され、読み直した内容に更新される', async () => {
    const store = createAppDataStore()
    let notified = 0
    const stop = store.subscribe(() => {
      notified += 1
    })
    try {
      await waitFor(() => store.getSnapshot().status === 'ready')
      const task = await createTask({ title: '追加' })
      await waitFor(() => store.getSnapshot().tasks.length === 1)

      await updateTask(task.id, { title: '編集後' })
      await waitFor(() => store.getSnapshot().tasks[0]?.title === '編集後')

      await softDeleteTask(task.id)
      await waitFor(() => store.getSnapshot().tasks.length === 0)
      expect(notified).toBeGreaterThanOrEqual(4)
    } finally {
      stop()
    }
  })

  test('読み込みに失敗したらエラーの状態と表示用のメッセージにする', async () => {
    const failing: AppDataSource = {
      initialize: async () => undefined,
      loadTasks: async () => {
        throw new Error('IndexedDB が使えない')
      },
      loadCalendarEvents: async () => [],
      loadPraiseRecords: async () => [],
      loadParticipantId: async () => null,
      subscribeChanges: () => () => undefined,
    }
    const store = createAppDataStore(failing)
    const originalError = console.error
    console.error = () => undefined // 想定どおりのエラーログを表示しない
    const stop = store.subscribe(() => undefined)
    try {
      await waitFor(() => store.getSnapshot().status === 'error')
      expect(store.getSnapshot().errorMessage).toContain('読み込めませんでした')
    } finally {
      stop()
      console.error = originalError
    }
  })
})
