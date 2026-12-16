import { useState } from 'react'
import { useAppData } from '../hooks/useAppData'
import { useToday } from '../hooks/useToday'
import { localDateToDate, toLocalDate } from '../lib/dateUtils'
import { isScheduledOn, tasksOnDate } from '../lib/taskSelectors'
import type { CalendarEvent } from '../types/calendarEvent'
import type { LocalDate, Task } from '../types/task'
import './CalendarPage.css'

// カレンダー画面。保存されているタスクのうち、予定期間がその日を含むか、
// 締切がその日のタスクを表示する（lib/taskSelectors.ts の tasksOnDate()）。
// ドットの色: その日にやる予定のタスクが全部完了なら緑、未完了が残っていれば赤。
// 締切だけで表示されている日（その日にやる予定のタスクが無い日）は今の青のまま。
// 私的な予定（タスクとは別）がある日にはグレーのドットも付け、下の一覧にも出す。

const WEEKDAYS = ['月', '火', '水', '木', '金', '土', '日']

function formatDay(date: Date) {
  return `${date.getMonth() + 1}月${date.getDate()}日（${'日月火水木金土'[date.getDay()]}）`
}

/** 優先度順: 最優先 → 通常 → 最低。優先度が無いタスクは通常として扱う */
function priorityRank(task: Task): number {
  const priority = task.priority ?? 'normal'
  return priority === 'highest' ? 0 : priority === 'lowest' ? 2 : 1
}

/** その日に表示する私的な予定（期間にその日が含まれるもの、作った順） */
function eventsOnDate(
  events: CalendarEvent[],
  dateKey: LocalDate,
): CalendarEvent[] {
  return events
    .filter((event) => event.startDate <= dateKey && dateKey <= event.endDate)
    .sort((a, b) =>
      a.createdAt === b.createdAt
        ? a.id.localeCompare(b.id)
        : a.createdAt.localeCompare(b.createdAt),
    )
}

/** 下のタスク一覧の並び（今日のタスクと同じ: 完了は下、未完了の中では優先度順） */
function compareByPriority(a: Task, b: Task): number {
  return (
    Number(a.completedAt !== null) - Number(b.completedAt !== null) ||
    priorityRank(a) - priorityRank(b)
  )
}

export default function CalendarPage() {
  const { status, tasks, calendarEvents, errorMessage } = useAppData()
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
  // 今月の「0日」は前月の末日になる。月初の空欄には前月の日付を薄く出す
  const daysInPrevMonth = new Date(year, month, 0).getDate()
  // 最終週も7マスでそろえるため、月末の空欄には翌月の日付を薄く出す。
  // 月が日曜で終わって空欄が無いときは、翌月を1週間分（7マス）出す
  const lastWeekRemainder = (firstDayOffset + daysInMonth) % 7
  const trailingCount = lastWeekRemainder === 0 ? 7 : 7 - lastWeekRemainder
  const selectedDate =
    selectedDay === null ? null : new Date(year, month, selectedDay)
  const selectedKey = selectedDate === null ? null : toLocalDate(selectedDate)
  const selectedTasks =
    selectedKey === null
      ? []
      : [...tasksOnDate(tasks, selectedKey)].sort(compareByPriority)
  const selectedEvents =
    selectedKey === null ? [] : eventsOnDate(calendarEvents, selectedKey)

  function changeMonth(offset: number) {
    setDisplayMonth(
      (current) =>
        new Date(current.getFullYear(), current.getMonth() + offset, 1),
    )
    setSelectedDay(null)
  }

  return (
    <main className="page calendar-page">
      <div className="calendar-header">
        <h1>カレンダー</h1>
        <ul className="calendar-legend">
          <li>
            <span
              className="calendar-dot calendar-dot-completed"
              aria-hidden="true"
            />
            完了
          </li>
          <li>
            <span
              className="calendar-dot calendar-dot-pending"
              aria-hidden="true"
            />
            未完了
          </li>
          <li>
            <span
              className="calendar-dot calendar-dot-event"
              aria-hidden="true"
            />
            予定
          </li>
        </ul>
      </div>
      <p className="ui-note">
        予定日（期間を含む）または締切が設定されたタスクと、私的な予定を表示します。日付を選ぶと、その日のタスク・予定を確認できます。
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
        {Array.from({ length: firstDayOffset }, (_, index) => {
          // 前月の末日からさかのぼった日付
          const day = daysInPrevMonth - firstDayOffset + 1 + index
          return (
            <span
              key={`prev-${day}`}
              className="calendar-day calendar-day-outside"
              aria-hidden="true"
            >
              <span>{day}</span>
            </span>
          )
        })}
        {Array.from({ length: daysInMonth }, (_, index) => {
          const day = index + 1
          const date = new Date(year, month, day)
          const dateKey = toLocalDate(date)
          const dayTasks = tasksOnDate(tasks, dateKey)
          const count = dayTasks.length
          const dayEvents = eventsOnDate(calendarEvents, dateKey)
          // 色分けの対象は、その日にやる予定のタスク（予定期間がその日を含むもの）だけ。
          // 締切だけで出ているタスクは対象にしない
          const scheduled = dayTasks.filter((task) =>
            isScheduledOn(task, dateKey),
          )
          const allCompleted =
            scheduled.length > 0 &&
            scheduled.every((task) => task.completedAt !== null)
          const isToday = dateKey === today

          return (
            <button
              key={day}
              type="button"
              className="ui-button calendar-day"
              aria-label={`${formatDay(date)} ${count > 0 ? `タスク${count}件${allCompleted ? '（すべて完了）' : ''}` : 'タスクなし'}${dayEvents.length > 0 ? `、予定${dayEvents.length}件` : ''}`}
              aria-pressed={selectedDay === day}
              aria-current={isToday ? 'date' : undefined}
              onClick={() => setSelectedDay(day)}
            >
              <span>{day}</span>
              {(count > 0 || dayEvents.length > 0) && (
                <span className="calendar-dots" aria-hidden="true">
                  {count > 0 && (
                    <span
                      className={`calendar-dot ${
                        scheduled.length === 0
                          ? ''
                          : allCompleted
                            ? 'calendar-dot-completed'
                            : 'calendar-dot-pending'
                      }`}
                    />
                  )}
                  {dayEvents.length > 0 && (
                    <span className="calendar-dot calendar-dot-event" />
                  )}
                </span>
              )}
            </button>
          )
        })}
        {Array.from({ length: trailingCount }, (_, index) => {
          const day = index + 1
          return (
            <span
              key={`next-${day}`}
              className="calendar-day calendar-day-outside"
              aria-hidden="true"
            >
              <span>{day}</span>
            </span>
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
            ? `${formatDay(selectedDate)}のタスク・予定`
            : '選択日のタスク・予定'}
        </h2>
        {selectedDate === null || selectedKey === null ? (
          <p className="calendar-message">
            日付を選ぶと、その日のタスク・予定を表示します。
          </p>
        ) : status === 'loading' ? (
          <p className="calendar-message">読み込み中…</p>
        ) : selectedTasks.length === 0 && selectedEvents.length === 0 ? (
          <p className="calendar-message">タスク・予定はありません。</p>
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
                <span
                  className={`calendar-dot ${
                    task.completedAt !== null
                      ? 'calendar-dot-completed'
                      : 'calendar-dot-pending'
                  }`}
                  aria-hidden="true"
                />
                {task.title}
                {!isScheduledOn(task, selectedKey) && (
                  <span className="ui-pill calendar-deadline-pill">締切</span>
                )}
              </li>
            ))}
            {selectedEvents.map((event) => (
              <li key={`event-${event.id}`}>
                <span
                  className="calendar-dot calendar-dot-event"
                  aria-hidden="true"
                />
                {event.title}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  )
}
