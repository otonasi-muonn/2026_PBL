import { describe, expect, test } from 'bun:test'
import {
  calendarEventsOnDate,
  formatCalendarEventTime,
} from '../src/lib/calendarEventSelectors'
import type { CalendarEvent } from '../src/types/calendarEvent'

function event(overrides: Partial<CalendarEvent>): CalendarEvent {
  return {
    id: 'event-1',
    title: 'アルバイト',
    startDate: '2026-12-16',
    endDate: '2026-12-16',
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
    deletedAt: null,
    ...overrides,
  }
}

describe('calendarEventsOnDate', () => {
  test('単一日の予定はその日だけに出る', () => {
    const events = [event({})]
    expect(calendarEventsOnDate(events, '2026-12-15')).toEqual([])
    expect(calendarEventsOnDate(events, '2026-12-16')).toHaveLength(1)
    expect(calendarEventsOnDate(events, '2026-12-17')).toEqual([])
  })

  test('複数日にまたがる予定は期間中の毎日出る（開始日・終了日を含む）', () => {
    const events = [event({ startDate: '2026-12-16', endDate: '2026-12-18' })]
    expect(calendarEventsOnDate(events, '2026-12-16')).toHaveLength(1)
    expect(calendarEventsOnDate(events, '2026-12-17')).toHaveLength(1)
    expect(calendarEventsOnDate(events, '2026-12-18')).toHaveLength(1)
    expect(calendarEventsOnDate(events, '2026-12-19')).toEqual([])
  })

  test('論理削除された予定は出ない', () => {
    const events = [event({ deletedAt: '2026-12-16T01:00:00.000Z' })]
    expect(calendarEventsOnDate(events, '2026-12-16')).toEqual([])
  })

  test('作った順に並ぶ（同時刻なら id の順）', () => {
    const later = event({
      id: 'event-2',
      title: '歯医者',
      createdAt: '2026-12-16T02:00:00.000Z',
    })
    const earlier = event({
      id: 'event-1',
      createdAt: '2026-12-16T01:00:00.000Z',
    })
    const sameTime = event({
      id: 'event-0',
      title: '買い物',
      createdAt: '2026-12-16T01:00:00.000Z',
    })
    const result = calendarEventsOnDate(
      [later, earlier, sameTime],
      '2026-12-16',
    )
    expect(result.map((e) => e.id)).toEqual(['event-0', 'event-1', 'event-2'])
  })

  test('開始時刻がある予定が時刻順に先に並び、時刻なしは後ろに作った順で並ぶ', () => {
    const noTime = event({
      id: 'event-1',
      createdAt: '2026-12-16T01:00:00.000Z',
    })
    const afternoon = event({
      id: 'event-2',
      title: 'アルバイト',
      startTime: '13:00',
      endTime: '17:00',
      createdAt: '2026-12-16T02:00:00.000Z',
    })
    const morning = event({
      id: 'event-3',
      title: '歯医者',
      startTime: '09:30',
      endTime: '10:00',
      createdAt: '2026-12-16T03:00:00.000Z',
    })
    const result = calendarEventsOnDate(
      [noTime, afternoon, morning],
      '2026-12-16',
    )
    expect(result.map((e) => e.id)).toEqual(['event-3', 'event-2', 'event-1'])
  })

  test('元の配列の並びは変えない', () => {
    const events = [
      event({ id: 'event-2', createdAt: '2026-12-16T02:00:00.000Z' }),
      event({ id: 'event-1', createdAt: '2026-12-16T01:00:00.000Z' }),
    ]
    calendarEventsOnDate(events, '2026-12-16')
    expect(events.map((e) => e.id)).toEqual(['event-2', 'event-1'])
  })
})

describe('formatCalendarEventTime', () => {
  test('開始と終了があれば範囲で出す', () => {
    expect(
      formatCalendarEventTime(event({ startTime: '13:00', endTime: '17:00' })),
    ).toBe('13:00〜17:00')
  })

  test('片方だけでも出す', () => {
    expect(formatCalendarEventTime(event({ startTime: '13:00' }))).toBe(
      '13:00〜',
    )
    expect(formatCalendarEventTime(event({ endTime: '17:00' }))).toBe('〜17:00')
  })

  test('時刻がなければ null（旧データの未定義も含む）', () => {
    expect(formatCalendarEventTime(event({}))).toBeNull()
    expect(
      formatCalendarEventTime(event({ startTime: null, endTime: null })),
    ).toBeNull()
  })
})
