import type { CalendarEvent } from '../types/calendarEvent'
import type { LocalDate } from '../types/task'
import { DataOperationError } from './dataErrors'
import { emitDataChanged } from './dataEvents'
import { nowIso } from './dateUtils'
import { getDb, runWriteTransaction } from './db'
import { createId } from './id'
import { normalizeOptionalDate } from './taskRepository'
import type { ClockOptions } from './taskRepository'

// 私的な予定（タスクとは別）の読み書き。
// 今週の予定画面で追加・編集・削除し、カレンダー画面に表示する（今日のタスクには出さない）。
// 論理削除したものは、タスクと同じく purgeExpiredDeletedData() で物理削除される。

export const CALENDAR_EVENT_TITLE_MAX_LENGTH = 100

export type NewCalendarEventInput = {
  title: string
  startDate: LocalDate
  /** 省略・null なら startDate と同じ日（単一日の予定） */
  endDate?: LocalDate | null
  /** 開始時刻 'HH:MM'。省略・null・空文字なら時刻なし */
  startTime?: string | null
  /** 終了時刻 'HH:MM'。省略・null・空文字なら時刻なし */
  endTime?: string | null
}

export type CalendarEventUpdate = {
  title?: string
  startDate?: LocalDate
  endDate?: LocalDate
  /** 'HH:MM'。null・空文字で時刻を消す。省略なら変更しない */
  startTime?: string | null
  /** 'HH:MM'。null・空文字で時刻を消す。省略なら変更しない */
  endTime?: string | null
}

function normalizeEventTitle(title: string): string {
  const value = title.trim()
  if (value.length === 0 || value.length > CALENDAR_EVENT_TITLE_MAX_LENGTH) {
    throw new DataOperationError(
      'invalid',
      `予定名は1〜${CALENDAR_EVENT_TITLE_MAX_LENGTH}文字で入力してください`,
    )
  }
  return value
}

function normalizeEventDates(
  start: LocalDate | null | undefined,
  end: LocalDate | null | undefined,
): Pick<CalendarEvent, 'startDate' | 'endDate'> {
  const startDate = normalizeOptionalDate(start, '予定の開始日')
  if (startDate === null) {
    throw new DataOperationError('invalid', '予定の開始日を入力してください')
  }
  const endDate = normalizeOptionalDate(end, '予定の終了日') ?? startDate
  if (startDate > endDate) {
    throw new DataOperationError(
      'invalid',
      '予定の開始日は終了日と同じか、それより前にしてください',
    )
  }
  return { startDate, endDate }
}

const EVENT_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/

function normalizeEventTime(
  value: string | null | undefined,
  label: string,
): string | null {
  if (value === null || value === undefined || value === '') return null
  if (!EVENT_TIME_PATTERN.test(value)) {
    throw new DataOperationError(
      'invalid',
      `${label}は HH:MM の形で入力してください`,
    )
  }
  return value
}

function normalizeEventTimes(
  start: string | null | undefined,
  end: string | null | undefined,
): Pick<CalendarEvent, 'startTime' | 'endTime'> {
  const startTime = normalizeEventTime(start, '予定の開始時刻')
  const endTime = normalizeEventTime(end, '予定の終了時刻')
  if (startTime !== null && endTime !== null && startTime > endTime) {
    throw new DataOperationError(
      'invalid',
      '予定の開始時刻は終了時刻と同じか、それより前にしてください',
    )
  }
  return { startTime, endTime }
}

/** 論理削除されていない私的な予定をすべて返す */
export async function listCalendarEvents(): Promise<CalendarEvent[]> {
  const db = await getDb()
  const events = await db.getAll('calendarEvents')
  return events.filter((event) => event.deletedAt === null)
}

export async function createCalendarEvent(
  input: NewCalendarEventInput,
  options: ClockOptions = {},
): Promise<CalendarEvent> {
  const timestamp = nowIso(options.now)
  const event: CalendarEvent = {
    id: createId(),
    title: normalizeEventTitle(input.title),
    ...normalizeEventDates(input.startDate, input.endDate),
    ...normalizeEventTimes(input.startTime, input.endTime),
    createdAt: timestamp,
    updatedAt: timestamp,
    deletedAt: null,
  }
  await runWriteTransaction(['calendarEvents'], async (tx) => {
    await tx.objectStore('calendarEvents').add(event)
  })
  emitDataChanged()
  return event
}

export async function updateCalendarEvent(
  id: string,
  update: CalendarEventUpdate,
  options: ClockOptions = {},
): Promise<CalendarEvent> {
  const timestamp = nowIso(options.now)
  const event = await runWriteTransaction(['calendarEvents'], async (tx) => {
    const store = tx.objectStore('calendarEvents')
    const current = await store.get(id)
    if (!current) {
      throw new DataOperationError('not_found', '予定が見つかりません')
    }
    if (current.deletedAt !== null) {
      throw new DataOperationError('deleted', '削除された予定は編集できません')
    }
    const next: CalendarEvent = {
      ...current,
      title:
        update.title !== undefined
          ? normalizeEventTitle(update.title)
          : current.title,
      ...normalizeEventDates(
        update.startDate ?? current.startDate,
        update.endDate ?? current.endDate,
      ),
      ...normalizeEventTimes(
        update.startTime !== undefined ? update.startTime : current.startTime,
        update.endTime !== undefined ? update.endTime : current.endTime,
      ),
      updatedAt: timestamp,
    }
    await store.put(next)
    return next
  })
  emitDataChanged()
  return event
}

/** 論理削除（保持期間を過ぎたら purgeExpiredDeletedData() で物理削除される） */
export async function softDeleteCalendarEvent(
  id: string,
  options: ClockOptions = {},
): Promise<void> {
  const timestamp = nowIso(options.now)
  const changed = await runWriteTransaction(['calendarEvents'], async (tx) => {
    const store = tx.objectStore('calendarEvents')
    const current = await store.get(id)
    if (!current) {
      throw new DataOperationError('not_found', '予定が見つかりません')
    }
    if (current.deletedAt !== null) return false
    await store.put({ ...current, deletedAt: timestamp, updatedAt: timestamp })
    return true
  })
  if (changed) emitDataChanged()
}
