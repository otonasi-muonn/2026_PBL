import type { CSSProperties } from 'react'
import { useState } from 'react'
import Icon from '../components/Icon'
import { useAppData } from '../hooks/useAppData'
import { useToday } from '../hooks/useToday'
import { isCompletedOnDate, summarizeDayAchievement } from '../lib/achievement'
import {
  calendarEventsOnDate,
  formatCalendarEventTime,
} from '../lib/calendarEventSelectors'
import {
  formatMonthDay,
  formatMonthDayLong,
  isoToLocalDate,
  localDateToDate,
  toLocalDate,
} from '../lib/dateUtils'
import {
  compareActiveTasks,
  isScheduledOn,
  isTaskOnDate,
} from '../lib/taskSelectors'
import './CalendarPage.css'

// カレンダー画面。当日の完了数（実完了日基準・親タスク単位）に応じて面積が広がる半透明の円で
// 積み重ねを穏やかに可視化する。タスクの予定がある日にはバーを、私的な予定がある日には
// 灰色のドットを付け、選択日のパネルにはタスクの後に私的な予定を表示する。

const WEEKDAYS = ['月', '火', '水', '木', '金', '土', '日']

function firstOfMonth(date: string) {
  const d = localDateToDate(date)
  return new Date(d.getFullYear(), d.getMonth(), 1)
}

export default function CalendarPage() {
  const { status, tasks, calendarEvents, errorMessage } = useAppData()
  const today = useToday()
  const [displayMonth, setDisplayMonth] = useState(() => firstOfMonth(today))
  const [selectedDay, setSelectedDay] = useState<number | null>(() =>
    localDateToDate(today).getDate(),
  )
  const year = displayMonth.getFullYear()
  const month = displayMonth.getMonth()
  // 1日の前に入れる空きマスの数（月曜始まり。getDay() は日曜=0）
  const firstDayOffset = (displayMonth.getDay() + 6) % 7
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const daysInPrevMonth = new Date(year, month, 0).getDate()
  const lastWeekRemainder = (firstDayOffset + daysInMonth) % 7
  const trailingCount = lastWeekRemainder === 0 ? 0 : 7 - lastWeekRemainder

  const selectedKey =
    selectedDay === null
      ? null
      : toLocalDate(new Date(year, month, selectedDay))
  const selectedSummary =
    selectedKey === null ? null : summarizeDayAchievement(tasks, selectedKey)
  const selectedTasks = selectedSummary
    ? [...selectedSummary.tasks].sort(compareActiveTasks)
    : []
  const selectedEvents =
    selectedKey === null
      ? []
      : calendarEventsOnDate(calendarEvents, selectedKey)
  const isShowingToday = selectedKey === today

  function changeMonth(offset: number) {
    setDisplayMonth(
      (current) =>
        new Date(current.getFullYear(), current.getMonth() + offset, 1),
    )
    setSelectedDay(null)
  }

  function goToToday() {
    setDisplayMonth(firstOfMonth(today))
    setSelectedDay(localDateToDate(today).getDate())
  }

  const summaryParts: string[] = []
  if (selectedSummary && selectedSummary.completedCount > 0) {
    summaryParts.push(`完了 ${selectedSummary.completedCount}件`)
  }
  if (selectedSummary && selectedSummary.plannedCount > 0) {
    summaryParts.push(`タスク予定 ${selectedSummary.plannedCount}件`)
  }
  if (selectedEvents.length > 0) {
    summaryParts.push(`予定 ${selectedEvents.length}件`)
  }

  return (
    <main className="page calendar-page">
      <header className="page-header">
        <h1>カレンダー</h1>
      </header>

      {status === 'error' && (
        <p className="ui-error" role="alert">
          {errorMessage}
        </p>
      )}

      <div className="calendar-layout">
        <section aria-labelledby="calendar-month">
          <div className="calendar-toolbar">
            <h2
              id="calendar-month"
              className="calendar-month"
              aria-live="polite"
            >
              {year}年{month + 1}月
            </h2>
            <div className="calendar-nav">
              {!isShowingToday && (
                <button
                  type="button"
                  className="ui-text-button"
                  onClick={goToToday}
                >
                  今日
                </button>
              )}
              <button
                type="button"
                className="ui-icon-button"
                aria-label="前の月"
                title="前の月"
                onClick={() => changeMonth(-1)}
              >
                <Icon name="chevronLeft" />
              </button>
              <button
                type="button"
                className="ui-icon-button"
                aria-label="次の月"
                title="次の月"
                onClick={() => changeMonth(1)}
              >
                <Icon name="chevronRight" />
              </button>
            </div>
          </div>

          <div className="calendar-grid">
            {WEEKDAYS.map((weekday) => (
              <div
                key={weekday}
                className="calendar-weekday"
                aria-hidden="true"
              >
                {weekday}
              </div>
            ))}
            {Array.from({ length: firstDayOffset }, (_, index) => {
              const day = daysInPrevMonth - firstDayOffset + 1 + index
              return (
                <span
                  key={`prev-${day}`}
                  className="calendar-day calendar-day-outside"
                  aria-hidden="true"
                >
                  <span className="calendar-day-number">{day}</span>
                </span>
              )
            })}
            {Array.from({ length: daysInMonth }, (_, index) => {
              const day = index + 1
              const dateKey = toLocalDate(new Date(year, month, day))
              const summary = summarizeDayAchievement(tasks, dateKey)
              const dayEvents = calendarEventsOnDate(calendarEvents, dateKey)
              const isToday = dateKey === today
              const statusParts: string[] = []
              if (summary.completedCount > 0) {
                statusParts.push(`完了${summary.completedCount}件`)
              }
              if (summary.plannedCount > 0) {
                statusParts.push(`タスク予定${summary.plannedCount}件`)
              }
              if (dayEvents.length > 0) {
                statusParts.push(`予定${dayEvents.length}件`)
              }
              const statusText =
                statusParts.length === 0 ? '予定なし' : statusParts.join('・')

              const circleStyle =
                summary.circleSizePx > 0
                  ? ({
                      '--circle-size': `${summary.circleSizePx}px`,
                    } as CSSProperties)
                  : undefined

              return (
                <button
                  key={day}
                  type="button"
                  className="calendar-day"
                  aria-label={`${formatMonthDayLong(dateKey)}${isToday ? '（今日）' : ''} ${statusText}`}
                  aria-pressed={selectedDay === day}
                  aria-current={isToday ? 'date' : undefined}
                  onClick={() => setSelectedDay(day)}
                >
                  {summary.circleSizePx > 0 && (
                    <span
                      className="calendar-achievement-circle"
                      style={circleStyle}
                      aria-hidden="true"
                    />
                  )}
                  <span className="calendar-day-number">{day}</span>
                  {(summary.plannedCount > 0 || dayEvents.length > 0) && (
                    <span className="calendar-day-markers" aria-hidden="true">
                      {summary.plannedCount > 0 && (
                        <span className="calendar-day-plan-bar" />
                      )}
                      {dayEvents.length > 0 && (
                        <span className="calendar-day-event-dot" />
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
                  <span className="calendar-day-number">{day}</span>
                </span>
              )
            })}
          </div>

          <p className="calendar-legend" aria-hidden="true">
            <span className="calendar-legend-item">
              <span className="calendar-legend-circles">
                <span className="calendar-legend-dot calendar-legend-dot-sm" />
                <span className="calendar-legend-dot calendar-legend-dot-lg" />
              </span>
              完了した数
            </span>
            <span className="calendar-legend-item">
              <span className="calendar-legend-plan-bar" />
              タスク予定あり
            </span>
            <span className="calendar-legend-item">
              <span className="calendar-legend-event-dot" />
              予定
            </span>
          </p>
        </section>

        <section
          className="calendar-details"
          aria-labelledby="calendar-selected-heading"
          aria-live="polite"
        >
          <h2
            id="calendar-selected-heading"
            className="calendar-details-heading"
          >
            {selectedKey
              ? formatMonthDayLong(selectedKey)
              : '日付を選んでください'}
          </h2>
          {summaryParts.length > 0 && (
            <p className="calendar-details-summary">
              {summaryParts.join('・')}
            </p>
          )}
          {selectedKey === null ? (
            <p className="ui-empty">
              日付を選ぶと、その日の予定と完了したタスクが表示されます。
            </p>
          ) : status === 'loading' ? (
            <p className="ui-empty">読み込み中…</p>
          ) : selectedTasks.length === 0 && selectedEvents.length === 0 ? (
            <p className="ui-empty">この日の予定・完了はありません。</p>
          ) : (
            <ul className="calendar-items">
              {selectedTasks.map((task) => {
                const completed = task.completedAt !== null
                const completedOnDay = isCompletedOnDate(task, selectedKey)
                const plannedOnDay = isTaskOnDate(task, selectedKey)
                const deadlineOnly =
                  plannedOnDay && !isScheduledOn(task, selectedKey)
                const metaParts: string[] = []
                if (deadlineOnly) metaParts.push('締切')
                if (completedOnDay) {
                  metaParts.push('この日に完了')
                } else if (completed && task.completedAt) {
                  metaParts.push(
                    `${formatMonthDay(isoToLocalDate(task.completedAt))}に完了`,
                  )
                }
                return (
                  <li
                    key={task.id}
                    className={
                      completed ? 'calendar-item is-completed' : 'calendar-item'
                    }
                  >
                    <span className="calendar-item-mark" aria-hidden="true">
                      {completed && <Icon name="check" />}
                    </span>
                    <div className="calendar-item-body">
                      <span className="calendar-item-title">{task.title}</span>
                      {metaParts.length > 0 && (
                        <span
                          className={
                            completedOnDay
                              ? 'calendar-item-meta is-achieved'
                              : 'calendar-item-meta'
                          }
                        >
                          {metaParts.join('・')}
                        </span>
                      )}
                      {task.description && (
                        <span className="calendar-item-description">
                          {task.description}
                        </span>
                      )}
                    </div>
                  </li>
                )
              })}
              {selectedEvents.map((event) => {
                const time = formatCalendarEventTime(event)
                return (
                  <li
                    key={`event-${event.id}`}
                    className="calendar-item is-event"
                  >
                    <span
                      className="calendar-item-mark calendar-item-event-dot"
                      aria-hidden="true"
                    />
                    <div className="calendar-item-body">
                      <span className="calendar-item-title">{event.title}</span>
                      <span className="calendar-item-meta">
                        {time ? `${time}・予定` : '予定'}
                      </span>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </div>
    </main>
  )
}
