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

// カレンダー画面。各日の達成量はマイページと同じく「実際に完了した日」を基準として
// 健康管理アプリのような円で可視化し、あわせて予定・締切がある日の予定表示も維持する。

const WEEKDAYS = ['月', '火', '水', '木', '金', '土', '日']
const RING_RADIUS = 15
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS

function formatDay(date: Date) {
  return `${date.getMonth() + 1}月${date.getDate()}日（${'日月火水木金土'[date.getDay()]}）`
}

type DayRingProps = {
  day?: number
  completedCount: number
  hasPlan: boolean
  ratio: number
  size?: number
}

/** 日別の達成量に応じた円（予定のみの日は淡い輪、達成がある日は完了数に応じて円弧と塗りが満ちる） */
function DayAchievementRing({
  day,
  completedCount,
  hasPlan,
  ratio,
  size = 38,
}: DayRingProps) {
  const clamped = Math.min(Math.max(ratio, 0), 1)
  const dashOffset = RING_CIRCUMFERENCE * (1 - clamped)
  // 達成件数が多い日はリングと塗りにほんのり充実感を持たせる
  const strokeWidth =
    completedCount >= 4 ? 3.6 : completedCount >= 2 ? 3.1 : 2.6
  const fillClass =
    completedCount === 0
      ? 'calendar-ring-fill-none'
      : clamped >= 1
        ? completedCount >= 4
          ? 'calendar-ring-fill-rich'
          : 'calendar-ring-fill-full'
        : 'calendar-ring-fill-partial'
  const showRing = hasPlan || completedCount > 0

  return (
    <span
      className="calendar-ring-wrap"
      style={{ width: size, height: size }}
      aria-hidden={day === undefined ? 'true' : undefined}
    >
      {showRing && (
        <svg
          className="calendar-ring-svg"
          viewBox="0 0 36 36"
          aria-hidden="true"
        >
          <circle
            className={`calendar-ring-bg ${fillClass}`}
            cx="18"
            cy="18"
            r={RING_RADIUS}
            strokeWidth={2.4}
          />
          {completedCount > 0 && (
            <circle
              className="calendar-ring-arc"
              cx="18"
              cy="18"
              r={RING_RADIUS}
              strokeWidth={strokeWidth}
              strokeDasharray={RING_CIRCUMFERENCE}
              strokeDashoffset={dashOffset}
              transform="rotate(-90 18 18)"
            />
          )}
        </svg>
      )}
      {day !== undefined && <span className="calendar-day-number">{day}</span>}
    </span>
  )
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
            日々の予定と達成の積み重ねが円で表示されます。日付を選ぶと内訳を確認できます。
          </p>
        </div>
        <ul className="calendar-legend" aria-label="達成表示の凡例">
          <li>
            <DayAchievementRing
              completedCount={0}
              hasPlan={true}
              ratio={0}
              size={18}
            />
            予定あり
          </li>
          <li>
            <DayAchievementRing
              completedCount={1}
              hasPlan={true}
              ratio={1 / 3}
              size={18}
            />
            1〜2件達成
          </li>
          <li>
            <DayAchievementRing
              completedCount={3}
              hasPlan={true}
              ratio={1}
              size={18}
            />
            3件以上達成
          </li>
        </ul>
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
                <DayAchievementRing
                  day={day}
                  completedCount={summary.completedCount}
                  hasPlan={summary.plannedCount > 0}
                  ratio={summary.ratio}
                />
                {summary.completedCount > 0 ? (
                  <span className="calendar-day-count" aria-hidden="true">
                    {summary.completedCount}件
                  </span>
                ) : summary.plannedCount > 0 ? (
                  <span className="calendar-day-plan-count" aria-hidden="true">
                    予定{summary.plannedCount}
                  </span>
                ) : null}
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
