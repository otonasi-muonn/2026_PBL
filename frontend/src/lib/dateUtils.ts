import type { IsoDateTime, LocalDate } from '../types/task'

// 日付の扱いをこのファイルにまとめる。
// - 予定日・締切は「ローカル日付」の文字列 'YYYY-MM-DD' のまま扱う（Date に変換して保存しない）
// - 完了日時などは UTC の ISO 8601 で保存し、日単位で比べるときは isoToLocalDate() で
//   端末のタイムゾーンのローカル日付に変換する

const LOCAL_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const WEEKDAYS = '日月火水木金土'
const MS_PER_DAY = 24 * 60 * 60 * 1000

function splitLocalDate(value: string): [number, number, number] | null {
  const match = LOCAL_DATE_RE.exec(value)
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

/** 'YYYY-MM-DD' の形で、実在する日付か（2 月 30 日や入力途中の 0002-11-24 などは false） */
export function isLocalDate(value: unknown): value is LocalDate {
  if (typeof value !== 'string') return false
  const parts = splitLocalDate(value)
  if (!parts) return false
  const [year, month, day] = parts
  // 0〜99 年は Date で 1900 年代に読み替えられるため、ここで弾かれる（実用上の日付だけ通す）
  const date = new Date(year, month - 1, day)
  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  )
}

/** Date を、端末のタイムゾーンでのローカル日付 'YYYY-MM-DD' にする */
export function toLocalDate(date: Date): LocalDate {
  const year = String(date.getFullYear()).padStart(4, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** 今日のローカル日付 */
export function todayLocalDate(now: Date = new Date()): LocalDate {
  return toLocalDate(now)
}

/** 今の日時（UTC の ISO 8601） */
export function nowIso(now: Date = new Date()): IsoDateTime {
  return now.toISOString()
}

/** UTC の日時を、端末のタイムゾーンでのローカル日付にする（日単位の集計に使う） */
export function isoToLocalDate(iso: IsoDateTime): LocalDate {
  return toLocalDate(new Date(iso))
}

/** ローカル日付を、その日の正午（ローカル時刻）の Date にする。正午にするのは夏時間の切り替えを避けるため */
export function localDateToDate(value: LocalDate): Date {
  const parts = splitLocalDate(value)
  if (!parts || !isLocalDate(value)) {
    throw new RangeError(`日付の形式が正しくありません: ${value}`)
  }
  const [year, month, day] = parts
  return new Date(year, month - 1, day, 12)
}

/** ローカル日付に日数を足す（負の数なら引く） */
export function addDays(value: LocalDate, days: number): LocalDate {
  const date = localDateToDate(value)
  date.setDate(date.getDate() + days)
  return toLocalDate(date)
}

/** later − earlier の日数（ローカル日付どうし。時刻やタイムゾーンの影響を受けない） */
export function diffInDays(later: LocalDate, earlier: LocalDate): number {
  const toUtcDay = (value: LocalDate) => {
    const date = localDateToDate(value)
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())
  }
  return Math.round((toUtcDay(later) - toUtcDay(earlier)) / MS_PER_DAY)
}

/** date が start〜end（両端を含む）に入っているか。'YYYY-MM-DD' は文字列の順序 = 日付の順序 */
export function isDateInRange(
  date: LocalDate,
  start: LocalDate,
  end: LocalDate,
): boolean {
  return start <= date && date <= end
}

/** 曜日の 1 文字（日月火水木金土） */
export function weekdayLabel(value: LocalDate): string {
  return WEEKDAYS[localDateToDate(value).getDay()]
}

/** 画面表示用の 'M/D(曜)'（例: 12/2(水)） */
export function formatMonthDay(value: LocalDate): string {
  const date = localDateToDate(value)
  return `${date.getMonth() + 1}/${date.getDate()}(${weekdayLabel(value)})`
}

/** 画面表示用の 'M月D日（曜）'（例: 12月2日（水）） */
export function formatMonthDayLong(value: LocalDate): string {
  const date = localDateToDate(value)
  return `${date.getMonth() + 1}月${date.getDate()}日（${weekdayLabel(value)}）`
}

/** 今日から近い日は「昨日・今日・明日」、それ以外は 'M/D(曜)' で表す */
export function formatRelativeDay(value: LocalDate, today: LocalDate): string {
  const days = diffInDays(value, today)
  if (days === 0) return '今日'
  if (days === 1) return '明日'
  if (days === -1) return '昨日'
  return formatMonthDay(value)
}
