import { beforeEach, describe, expect, test } from 'bun:test'
import { resetDatabase, waitFor } from './setup'
import { createAppDataStore } from '../src/lib/appData'
import type { AppDataSource } from '../src/lib/appData'
import {
  createTask,
  softDeleteTask,
  updateTask,
} from '../src/lib/taskRepository'
import {
  createCalendarEvent,
  softDeleteCalendarEvent,
  updateCalendarEvent,
} from '../src/lib/calendarEventRepository'
import { saveUserProfile } from '../src/lib/userProfile'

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

      await saveUserProfile({ name: '山田 花子', icon: 'preset:leaf' })
      await waitFor(
        () =>
          store.getSnapshot().userProfile.name === '山田 花子' &&
          store.getSnapshot().userProfile.icon === 'preset:leaf',
      )
      expect(notified).toBeGreaterThanOrEqual(5)
    } finally {
      stop()
    }
  })

  test('私的な予定の登録・編集・削除が通知され、読み直した内容に更新される', async () => {
    const store = createAppDataStore()
    const stop = store.subscribe(() => undefined)
    try {
      await waitFor(() => store.getSnapshot().status === 'ready')
      expect(store.getSnapshot().calendarEvents).toEqual([])

      const event = await createCalendarEvent({
        title: 'アルバイト',
        startDate: '2026-12-18',
      })
      await waitFor(() => store.getSnapshot().calendarEvents.length === 1)
      // 私的な予定はタスクには入らない（今日のタスクに出ない）
      expect(store.getSnapshot().tasks).toEqual([])

      await updateCalendarEvent(event.id, { title: '歯医者' })
      await waitFor(
        () => store.getSnapshot().calendarEvents[0]?.title === '歯医者',
      )

      await softDeleteCalendarEvent(event.id)
      await waitFor(() => store.getSnapshot().calendarEvents.length === 0)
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
