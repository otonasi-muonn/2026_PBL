import { describe, expect, test } from 'bun:test'
import './setup'
import {
  addDays,
  diffInDays,
  formatMonthDay,
  formatMonthDayLong,
  formatRelativeDay,
  isDateInRange,
  isLocalDate,
  isoToLocalDate,
  nowIso,
  todayLocalDate,
} from '../src/lib/dateUtils'
import { at } from './setup'

describe('isLocalDate', () => {
  test('実在する YYYY-MM-DD だけを受け付ける', () => {
    expect(isLocalDate('2026-12-02')).toBe(true)
    expect(isLocalDate('2028-02-29')).toBe(true) // うるう年
    expect(isLocalDate('2026-02-29')).toBe(false)
    expect(isLocalDate('2026-02-30')).toBe(false)
    expect(isLocalDate('2026-1-2')).toBe(false)
    expect(isLocalDate('0002-11-24')).toBe(false) // 日付入力欄の入力途中の値
    expect(isLocalDate('')).toBe(false)
    expect(isLocalDate(null)).toBe(false)
  })
})

describe('日付の境界（タイムゾーン: Asia/Tokyo）', () => {
  test('UTC の日時は端末のローカル日付で日を判定する', () => {
    expect(isoToLocalDate('2026-12-01T14:59:59.999Z')).toBe('2026-12-01')
    expect(isoToLocalDate('2026-12-01T15:00:00.000Z')).toBe('2026-12-02')
  })

  test('今日の日付も UTC ではなくローカル日付になる', () => {
    expect(todayLocalDate(at('2026-12-01T15:30:00.000Z'))).toBe('2026-12-02')
  })

  test('日時は UTC の ISO 8601 で保存する', () => {
    expect(nowIso(at('2026-12-02T09:00:00+09:00'))).toBe(
      '2026-12-02T00:00:00.000Z',
    )
  })
})

describe('日付の計算', () => {
  test('月末・年末・うるう年をまたいで日数を足し引きできる', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
  })

  test('ローカル日付どうしの差の日数', () => {
    expect(diffInDays('2026-12-02', '2026-11-30')).toBe(2)
    expect(diffInDays('2027-01-01', '2026-12-31')).toBe(1)
    expect(diffInDays('2026-12-02', '2026-12-02')).toBe(0)
  })

  test('期間は両端を含む', () => {
    expect(isDateInRange('2026-12-01', '2026-12-01', '2026-12-03')).toBe(true)
    expect(isDateInRange('2026-12-03', '2026-12-01', '2026-12-03')).toBe(true)
    expect(isDateInRange('2026-12-04', '2026-12-01', '2026-12-03')).toBe(false)
  })

  test('画面表示用の M/D(曜)', () => {
    expect(formatMonthDay('2026-12-02')).toBe('12/2(水)')
  })

  test('画面表示用の M月D日（曜）', () => {
    expect(formatMonthDayLong('2026-12-02')).toBe('12月2日（水）')
  })

  test('今日に近い日は 昨日・今日・明日 で、それ以外は M/D(曜) で表す', () => {
    const today = '2026-12-31'
    expect(formatRelativeDay('2026-12-30', today)).toBe('昨日')
    expect(formatRelativeDay('2026-12-31', today)).toBe('今日')
    // 年をまたいでも 1 日後は明日
    expect(formatRelativeDay('2027-01-01', today)).toBe('明日')
    expect(formatRelativeDay('2027-01-02', today)).toBe('1/2(土)')
    expect(formatRelativeDay('2026-12-29', today)).toBe('12/29(火)')
  })
})
