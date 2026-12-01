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
// 現在の画面には登録する操作が無いため、データ層だけを用意している。
// 論理削除したものは、タスクと同じく purgeExpiredDeletedData() で物理削除される。

export const CALENDAR_EVENT_TITLE_MAX_LENGTH = 100

export type NewCalendarEventInput = {
  title: string
  startDate: LocalDate
  /** 省略・null なら startDate と同じ日（単一日の予定） */
  endDate?: LocalDate | null
}

export type CalendarEventUpdate = {
  title?: string
  startDate?: LocalDate
  endDate?: LocalDate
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
