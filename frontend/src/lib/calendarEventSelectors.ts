import type { CalendarEvent } from '../types/calendarEvent'
import type { LocalDate } from '../types/task'
import { isDateInRange } from './dateUtils'

// 私的な予定を画面で使うための抽出・並べ替えの純粋関数。
// タスク側の taskSelectors.ts と同じ役割で、
// 今週の予定・カレンダーの両方から同じ判定を使えるようにする。

/** その日に表示する私的な予定か（論理削除済みは出さない。期間にその日が含まれるか） */
export function isCalendarEventOnDate(
  event: CalendarEvent,
  date: LocalDate,
): boolean {
  return (
    event.deletedAt === null &&
    isDateInRange(date, event.startDate, event.endDate)
  )
}

/**
 * 表示順: 開始時刻がある予定を時刻の早い順に先に並べ、
 * 時刻のない予定はその後ろに作成が古い順で並べる。同時刻・同時作成は id の順。
 */
export function compareCalendarEventsByCreation(
  a: CalendarEvent,
  b: CalendarEvent,
): number {
  const aTime = a.startTime ?? null
  const bTime = b.startTime ?? null
  if (aTime !== null && bTime !== null && aTime !== bTime) {
    return aTime < bTime ? -1 : 1
  }
  if ((aTime === null) !== (bTime === null)) return aTime === null ? 1 : -1
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** 時刻の表示（例: '13:00〜15:00'、'13:00〜'、'〜15:00'）。時刻がなければ null */
export function formatCalendarEventTime(event: CalendarEvent): string | null {
  const start = event.startTime ?? null
  const end = event.endTime ?? null
  if (start === null && end === null) return null
  return `${start ?? ''}〜${end ?? ''}`
}

/** その日の私的な予定を表示順で返す（複数日にまたがる予定は期間中の毎日出る） */
export function calendarEventsOnDate(
  events: CalendarEvent[],
  date: LocalDate,
): CalendarEvent[] {
  return events
    .filter((event) => isCalendarEventOnDate(event, date))
    .sort(compareCalendarEventsByCreation)
}
