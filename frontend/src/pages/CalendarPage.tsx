import { useState } from 'react'
import './CalendarPage.css'

const WEEKDAYS = ['月', '火', '水', '木', '金', '土', '日']

// 表示月にかかわらず、同じ日に表示する仮の予定（完了かどうかも持つ）
type SamplePlan = {
  title: string
  completed: boolean
}

const SAMPLE_PLANS: Partial<Record<number, SamplePlan[]>> = {
  3: [{ title: '英単語を10個覚える', completed: true }],
  8: [{ title: '机の上を片付ける', completed: true }],
  12: [
    { title: 'レポートの構成を考える', completed: true },
    { title: 'メールを1通返す', completed: false },
  ],
  18: [{ title: '英単語を10個覚える', completed: false }],
  21: [{ title: '1週間の取り組みを振り返る', completed: true }],
  26: [{ title: 'レポートを1段落書く', completed: false }],
}

function formatDay(date: Date) {
  return `${date.getMonth() + 1}月${date.getDate()}日（${'日月火水木金土'[date.getDay()]}）`
}

export default function CalendarPage() {
  const [today] = useState(() => new Date())
  const [displayMonth, setDisplayMonth] = useState(
    () => new Date(today.getFullYear(), today.getMonth(), 1),
  )
  const [selectedDay, setSelectedDay] = useState<number | null>(today.getDate())
  const year = displayMonth.getFullYear()
  const month = displayMonth.getMonth()
  // 1日の前に入れる空きマスの数（月曜始まり。getDay() は日曜=0）
  const firstDayOffset = (displayMonth.getDay() + 6) % 7
  // 翌月の「0日」は今月の末日になる
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  // 今月の「0日」は前月の末日になる。月初の空欄には前月の日付を薄く出す
  const daysInPrevMonth = new Date(year, month, 0).getDate()
  // 最終週も7マスでそろえるため、月末の空欄には翌月の日付を薄く出す
  const trailingCount = (7 - ((firstDayOffset + daysInMonth) % 7)) % 7
  const selectedDate =
    selectedDay === null ? null : new Date(year, month, selectedDay)
  const selectedPlans =
    selectedDay === null ? [] : (SAMPLE_PLANS[selectedDay] ?? [])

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
        </ul>
      </div>
      <p className="ui-note">
        モック画面です。表示している予定はダミーデータで、どの月も同じ日に同じサンプルを表示します。
      </p>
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
          const plans = SAMPLE_PLANS[day] ?? []
          // その日の予定が全部完了なら緑、未完了が残っていればオレンジ
          const allCompleted =
            plans.length > 0 && plans.every((plan) => plan.completed)
          const isToday = date.toDateString() === today.toDateString()

          return (
            <button
              key={day}
              type="button"
              className="ui-button calendar-day"
              aria-label={`${formatDay(date)} ${plans.length > 0 ? `予定${plans.length}件${allCompleted ? '（すべて完了）' : ''}` : '予定なし'}`}
              aria-pressed={selectedDay === day}
              aria-current={isToday ? 'date' : undefined}
              onClick={() => setSelectedDay(day)}
            >
              <span>{day}</span>
              {plans.length > 0 && (
                <span
                  className={`calendar-dot ${allCompleted ? 'calendar-dot-completed' : 'calendar-dot-pending'}`}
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
            ? `${formatDay(selectedDate)}の予定（サンプル）`
            : '選択日の予定'}
        </h2>
        {selectedDate === null ? (
          <p className="calendar-message">
            日付を選ぶと、その日のサンプルの予定を表示します。
          </p>
        ) : selectedPlans.length === 0 ? (
          <p className="calendar-message">予定はありません。</p>
        ) : (
          <ul className="calendar-plans">
            {selectedPlans.map((plan) => (
              <li
                key={plan.title}
                className={
                  plan.completed ? 'calendar-plan-completed' : undefined
                }
              >
                {plan.title}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  )
}
