import { beforeEach, describe, expect, test } from 'bun:test'
import { at, resetDatabase, waitFor } from './setup'
import { createAppDataStore } from '../src/lib/appData'
import { getRsesAnsweredAt, markRsesAnswered } from '../src/lib/rsesAnswered'

beforeEach(resetDatabase)

describe('アンケート回答済みの記録', () => {
  test('未回答のときは null、記録すると初回回答の日時が返る', async () => {
    expect(await getRsesAnsweredAt()).toBeNull()

    const answeredAt = await markRsesAnswered({
      now: at('2026-12-23T10:00:00+09:00'),
    })
    expect(answeredAt).toBe('2026-12-23T01:00:00.000Z')
    expect(await getRsesAnsweredAt()).toBe(answeredAt)
  })

  test('2回目以降の回答では初回の日時を残す', async () => {
    const first = await markRsesAnswered({
      now: at('2026-12-23T10:00:00+09:00'),
    })
    const second = await markRsesAnswered({
      now: at('2027-01-20T10:00:00+09:00'),
    })
    expect(second).toBe(first)
    expect(await getRsesAnsweredAt()).toBe(first)
  })

  test('画面用ストアに反映され、記録すると通知される', async () => {
    const store = createAppDataStore()
    const stop = store.subscribe(() => undefined)
    try {
      await waitFor(() => store.getSnapshot().status === 'ready')
      expect(store.getSnapshot().rsesAnsweredAt).toBeNull()
      expect(store.getSnapshot().tasks).toEqual([])
      expect(store.getSnapshot().calendarEvents).toEqual([])

      await markRsesAnswered()
      await waitFor(() => store.getSnapshot().rsesAnsweredAt !== null)
    } finally {
      stop()
    }
  })
})
