import type { IsoDateTime, LocalDate } from './task'

/**
 * タスクとは別の私的な予定（例: アルバイト）。
 * タスクの集計や研究用データには含めない。
 */
export interface CalendarEvent {
  id: string
  /** 前後の空白を除いて 1〜100 文字 */
  title: string
  startDate: LocalDate
  /** 単一日の予定なら startDate と同じ日 */
  endDate: LocalDate
  /** 開始時刻 'HH:MM'。時刻を設定しない予定は null（旧データでは未定義） */
  startTime?: string | null
  /** 終了時刻 'HH:MM'。時刻を設定しない予定は null（旧データでは未定義） */
  endTime?: string | null
  createdAt: IsoDateTime
  updatedAt: IsoDateTime
  /** 論理削除の日時。null なら有効 */
  deletedAt: IsoDateTime | null
}
