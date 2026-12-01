import { useState } from 'react'
import { useAppData } from '../hooks/useAppData'
import { useToday } from '../hooks/useToday'
import { localDateToDate, toLocalDate } from '../lib/dateUtils'
import { isScheduledOn, tasksOnDate } from '../lib/taskSelectors'
import './CalendarPage.css'

// カレンダー画面。保存されているタスクのうち、予定期間がその日を含むか、
// 締切がその日のタスクを表示する（lib/taskSelectors.ts の tasksOnDate()）。

const WEEKDAYS = ['月', '火', '水', '木', '金', '土', '日']

function formatDay(date: Date) {
  return `${date.getMonth() + 1}月${date.getDate()}日（${'日月火水木金土'[date.getDay()]}）`
}

export default function CalendarPage() {
  const { status, tasks, errorMessage } = useAppData()
  // 「今日」の印は日付が変わると移る。表示中の月・選んだ日は利用者の操作のまま変えない
  const today = useToday()
  const [displayMonth, setDisplayMonth] = useState(() => {
    const date = localDateToDate(today)
    return new Date(date.getFullYear(), date.getMonth(), 1)
  })
  const [selectedDay, setSelectedDay] = useState<number | null>(() =>
    localDateToDate(today).getDate(),
  )
  const year = displayMonth.getFullYear()
  const month = displayMonth.getMonth()
  // 1日の前に入れる空きマスの数（月曜始まり。getDay() は日曜=0）
  const firstDayOffset = (displayMonth.getDay() + 6) % 7
  // 翌月の「0日」は今月の末日になる
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const selectedDate =
    selectedDay === null ? null : new Date(year, month, selectedDay)
  const selectedKey = selectedDate === null ? null : toLocalDate(selectedDate)
  const selectedTasks =
    selectedKey === null ? [] : tasksOnDate(tasks, selectedKey)

  function changeMonth(offset: number) {
    setDisplayMonth(
      (current) =>
        new Date(current.getFullYear(), current.getMonth() + offset, 1),
    )
    setSelectedDay(null)
  }

  return (
    <main className="page calendar-page">
      <h1>カレンダー</h1>
      <p className="ui-note">
        予定日（期間を含む）または締切が設定されたタスクを表示します。日付を選ぶと、その日のタスクを確認できます。
      </p>
      {status === 'error' && (
        <p className="calendar-error" role="alert">
          {errorMessage}
        </p>
      )}
      <div className="calendar-toolbar">
        <button
          type="button"
          className="ui-button"
          onClick={() => changeMonth(-1)}
        >
          前の月
        </button>
        <h2 className="calendar-month" aria-live="polite">
          {year}年{month + 1}月
        </h2>
        <button
          type="button"
          className="ui-button"
          onClick={() => changeMonth(1)}
        >
          次の月
        </button>
      </div>
      <div className="calendar-grid">
        {WEEKDAYS.map((weekday) => (
          <div key={weekday} className="calendar-weekday">
            {weekday}
          </div>
        ))}
        {Array.from({ length: firstDayOffset }, (_, index) => (
          <span key={`empty-${index}`} aria-hidden="true" />
        ))}
        {Array.from({ length: daysInMonth }, (_, index) => {
          const day = index + 1
          const date = new Date(year, month, day)
          const dateKey = toLocalDate(date)
          const count = tasksOnDate(tasks, dateKey).length
          const isToday = dateKey === today

          return (
            <button
              key={day}
              type="button"
              className="ui-button calendar-day"
              aria-label={`${formatDay(date)} ${count > 0 ? `タスク${count}件` : 'タスクなし'}`}
              aria-pressed={selectedDay === day}
              aria-current={isToday ? 'date' : undefined}
              onClick={() => setSelectedDay(day)}
            >
              <span>{day}</span>
              {count > 0 && (
                <span className="calendar-dot" aria-hidden="true" />
              )}
            </button>
          )
        })}
      </div>
      <section
        className="ui-box calendar-details"
        aria-labelledby="calendar-selected-heading"
        aria-live="polite"
      >
        <h2 id="calendar-selected-heading" className="calendar-details-heading">
          {selectedDate
            ? `${formatDay(selectedDate)}のタスク`
            : '選択日のタスク'}
        </h2>
        {selectedDate === null || selectedKey === null ? (
          <p className="calendar-message">
            日付を選ぶと、その日のタスクを表示します。
          </p>
        ) : status === 'loading' ? (
          <p className="calendar-message">読み込み中…</p>
        ) : selectedTasks.length === 0 ? (
          <p className="calendar-message">タスクはありません。</p>
        ) : (
          <ul className="calendar-plans">
            {selectedTasks.map((task) => (
              <li
                key={task.id}
                className={
                  task.completedAt !== null
                    ? 'calendar-plan-completed'
                    : undefined
                }
              >
                {task.title}
                {!isScheduledOn(task, selectedKey) && (
                  <span className="ui-pill calendar-deadline-pill">締切</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  )
}
