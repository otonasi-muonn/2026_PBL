import { useEffect, useState } from 'react'
import { todayLocalDate } from '../lib/dateUtils'
import type { LocalDate } from '../types/task'

/** 日付が変わったかを確かめる間隔 */
const CHECK_INTERVAL_MS = 60_000

/**
 * 今日のローカル日付（YYYY-MM-DD）。
 * 画面を開いたまま日付が変わっても新しい日付に切り替わるよう、1 分ごとと、
 * タブに戻ってきたとき（スマートフォンでアプリに戻ったときなど）に確かめ直す。
 * 日付が同じなら React は再描画しない。
 */
export function useToday(): LocalDate {
  const [today, setToday] = useState(() => todayLocalDate())

  useEffect(() => {
    const refresh = () => setToday(todayLocalDate())
    const timer = setInterval(refresh, CHECK_INTERVAL_MS)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])

  return today
}
