import type { CSSProperties } from 'react'
import { useState } from 'react'
import { useAppData } from '../hooks/useAppData'
import { useToday } from '../hooks/useToday'
import { isCompletedOnDate, summarizeDayAchievement } from '../lib/achievement'
import {
  formatMonthDay,
  isoToLocalDate,
  localDateToDate,
  toLocalDate,
} from '../lib/dateUtils'
import {
  compareActiveTasks,
  isScheduledOn,
  isTaskOnDate,
  priorityOf,
} from '../lib/taskSelectors'
import './CalendarPage.css'

// カレンダー画面。当日の達成量（実完了日基準）に応じて面積が広がる半透明の円で
// 積み重ねを穏やかに可視化する。予定のみの日には円を出さず、予定の確認機能は維持する。

const WEEKDAYS = ['月', '火', '水', '木', '金', '土', '日']

function formatDay(date: Date) {
  return `${date.getMonth() + 1}月${date.getDate()}日（${'日月火水木金土'[date.getDay()]}）`
}

export default function CalendarPage() {
  const { status, tasks, errorMessage } = useAppData()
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
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const daysInPrevMonth = new Date(year, month, 0).getDate()
  const lastWeekRemainder = (firstDayOffset + daysInMonth) % 7
  const trailingCount = lastWeekRemainder === 0 ? 7 : 7 - lastWeekRemainder

  const selectedDate =
    selectedDay === null ? null : new Date(year, month, selectedDay)
  const selectedKey = selectedDate === null ? null : toLocalDate(selectedDate)
  const selectedSummary =
    selectedKey === null ? null : summarizeDayAchievement(tasks, selectedKey)
  const selectedTasks = selectedSummary
    ? [...selectedSummary.tasks].sort(compareActiveTasks)
    : []

  function changeMonth(offset: number) {
    setDisplayMonth(
      (current) =>
        new Date(current.getFullYear(), current.getMonth() + offset, 1),
    )
    setSelectedDay(null)
  }

  return (
    <main className="page calendar-page">
      <header className="calendar-header">
        <div>
          <h1>カレンダー</h1>
          <p className="page-lead">
            達成した分だけ半透明の円が広がります。日付を選ぶとその日の予定と達成を確認できます。
          </p>
        </div>
        <div className="calendar-legend" aria-label="達成表示の凡例">
          <span className="calendar-legend-item">
            <span className="calendar-legend-circles" aria-hidden="true">
              <span className="calendar-legend-dot calendar-legend-dot-sm" />
              <span className="calendar-legend-dot calendar-legend-dot-md" />
              <span className="calendar-legend-dot calendar-legend-dot-lg" />
            </span>
            達成量に応じて円が拡大
          </span>
          <span className="calendar-legend-item">
            <span className="calendar-legend-plan-bar" aria-hidden="true" />
            予定あり
          </span>
        </div>
      </header>

      {status === 'error' && (
        <p className="calendar-error" role="alert">
          {errorMessage}
        </p>
      )}

      <div className="ui-box calendar-card">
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
            const date = new Date(year, month, day)
            const dateKey = toLocalDate(date)
            const summary = summarizeDayAchievement(tasks, dateKey)
            const isToday = dateKey === today
            const statusParts: string[] = []
            if (summary.completedCount > 0) {
              statusParts.push(`達成${summary.completedCount}件`)
            }
            if (summary.plannedCount > 0) {
              statusParts.push(`予定${summary.plannedCount}件`)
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
                className="ui-button calendar-day"
                aria-label={`${formatDay(date)} ${statusText}`}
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
                {summary.plannedCount > 0 && (
                  <span
                    className="calendar-day-plan-bar"
                    title={`予定 ${summary.plannedCount}件`}
                    aria-hidden="true"
                  />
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
      </div>

      <section
        className="ui-box calendar-details"
        aria-labelledby="calendar-selected-heading"
        aria-live="polite"
      >
        <div className="calendar-details-header">
          <h2
            id="calendar-selected-heading"
            className="calendar-details-heading"
          >
            {selectedDate ? `${formatDay(selectedDate)}の記録` : '選択日の記録'}
          </h2>
          {selectedSummary &&
            (selectedSummary.completedCount > 0 ||
              selectedSummary.plannedCount > 0) && (
              <div className="calendar-details-pills">
                {selectedSummary.completedCount > 0 && (
                  <span className="ui-pill calendar-summary-pill">
                    達成 {selectedSummary.completedCount}件
                  </span>
                )}
                {selectedSummary.plannedCount > 0 && (
                  <span className="ui-pill">
                    予定 {selectedSummary.plannedCount}件
                  </span>
                )}
              </div>
            )}
        </div>
        {selectedDate === null || selectedKey === null ? (
          <p className="calendar-message">
            日付を選ぶと、その日の予定と達成したタスクを表示します。
          </p>
        ) : status === 'loading' ? (
          <p className="calendar-message">読み込み中…</p>
        ) : selectedTasks.length === 0 ? (
          <p className="calendar-message">
            この日の予定・達成記録はありません。
          </p>
        ) : (
          <ul className="calendar-plans" role="list">
            {selectedTasks.map((task) => {
              const completed = task.completedAt !== null
              const completedOnDay = isCompletedOnDate(task, selectedKey)
              const plannedOnDay = isTaskOnDate(task, selectedKey)
              const deadlineOnly =
                plannedOnDay && !isScheduledOn(task, selectedKey)
              const priority = priorityOf(task)
              return (
                <li
                  key={task.id}
                  className={
                    completed
                      ? 'calendar-plan-item calendar-plan-completed'
                      : 'calendar-plan-item'
                  }
                >
                  <span
                    className={
                      completed
                        ? 'calendar-status-mark completed'
                        : 'calendar-status-mark'
                    }
                    aria-hidden="true"
                  >
                    {completed ? '✓' : ''}
                  </span>
                  <div className="calendar-plan-body">
                    <div className="calendar-plan-line">
                      <span className="calendar-plan-title">{task.title}</span>
                      {priority === 'highest' && !completed && (
                        <span className="ui-pill calendar-deadline-pill">
                          ★ 最優先
                        </span>
                      )}
                      {deadlineOnly && (
                        <span className="ui-pill calendar-deadline-pill">
                          締切
                        </span>
                      )}
                      {completedOnDay ? (
                        <span className="ui-pill calendar-achieved-pill">
                          この日に達成
                        </span>
                      ) : (
                        completed &&
                        task.completedAt && (
                          <span className="ui-pill calendar-deadline-pill">
                            {formatMonthDay(isoToLocalDate(task.completedAt))}
                            に達成
                          </span>
                        )
                      )}
                    </div>
                    {task.description && (
                      <p className="calendar-plan-description">
                        {task.description}
                      </p>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </main>
  )
}
