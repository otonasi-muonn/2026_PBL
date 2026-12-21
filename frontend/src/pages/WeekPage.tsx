import { useState } from 'react'
import Icon from '../components/Icon'
import { useAppData } from '../hooks/useAppData'
import { useToday } from '../hooks/useToday'
import {
  CALENDAR_EVENT_TITLE_MAX_LENGTH,
  createCalendarEvent,
  softDeleteCalendarEvent,
  updateCalendarEvent,
} from '../lib/calendarEventRepository'
import {
  calendarEventsOnDate,
  formatCalendarEventTime,
} from '../lib/calendarEventSelectors'
import { toUserMessage } from '../lib/dataErrors'
import { addDays, formatMonthDay, weekdayLabel } from '../lib/dateUtils'
import {
  softDeleteTask,
  TASK_TITLE_MAX_LENGTH,
  updateTask,
} from '../lib/taskRepository'
import {
  compareActiveTasks,
  isScheduledOn,
  tasksOnDate,
} from '../lib/taskSelectors'
import type { LocalDate } from '../types/task'
import './WeekPage.css'

// 直近7日間の予定画面。昨日・今日・未来5日間の各日について、
// 予定期間がその日を含むか、締切がその日のタスクと、私的な予定を表示する。
// この画面で追加した予定は私的な予定（CalendarEvent）として保存し、
// 今日のタスクには出さずカレンダーに表示する。タスク追加で入ったタスクは
// この画面で編集・削除してもタスクとして同期する。
// 広い画面では 7 列、狭い画面では日ごとの縦の一覧にする（WeekPage.css のコンテナクエリ）。

/** どの日のどの項目か（期間の予定は複数の日に出るため、日付も持つ） */
type CardTarget = { date: LocalDate; kind: 'task' | 'event'; id: string }

function isSameCard(
  target: CardTarget | null,
  date: LocalDate,
  kind: CardTarget['kind'],
  id: string,
) {
  return target?.date === date && target.kind === kind && target.id === id
}

export default function WeekPage() {
  const { status, tasks, calendarEvents, errorMessage } = useAppData()
  const today = useToday()
  // 表示範囲は「昨日・今日・未来5日間」の7日間（週の区切りは使わない）
  const days = Array.from({ length: 7 }, (_, index) =>
    addDays(today, index - 1),
  )
  // 追加フォーム（どの日に、どの名前・時刻で追加するか。時刻は空なら設定なし）
  const [addForm, setAddForm] = useState<{
    date: LocalDate
    title: string
    startTime: string
    endTime: string
  } | null>(null)
  // 押した予定をその場で編集する（時刻は私的な予定だけ。タスクは空のまま）
  const [editing, setEditing] = useState<
    (CardTarget & { title: string; startTime: string; endTime: string }) | null
  >(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // 保存は 1 つずつ行い、保存中は追加・編集・削除のボタンを押せなくする（連打による二重登録を防ぐ）。
  // 保存が終わったときは、保存したときのフォームのままなら閉じる（後から始めた入力は閉じない）
  const runSave = async (action: () => Promise<void>) => {
    if (saving) return
    setSaving(true)
    setActionError(null)
    try {
      await action()
    } catch (error) {
      setActionError(toUserMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const startEdit = (
    date: LocalDate,
    kind: CardTarget['kind'],
    id: string,
    title: string,
    startTime = '',
    endTime = '',
  ) => {
    setAddForm(null)
    setEditing({ date, kind, id, title, startTime, endTime })
  }

  const saveEdit = () => {
    const draft = editing
    if (!draft || !draft.title.trim()) return
    const original =
      draft.kind === 'task'
        ? tasks.find((task) => task.id === draft.id)
        : calendarEvents.find((event) => event.id === draft.id)
    const originalEvent =
      draft.kind === 'event'
        ? calendarEvents.find((event) => event.id === draft.id)
        : undefined
    const unchanged =
      original !== undefined &&
      original.title === draft.title.trim() &&
      (draft.kind === 'task' ||
        ((originalEvent?.startTime ?? '') === draft.startTime &&
          (originalEvent?.endTime ?? '') === draft.endTime))
    if (unchanged) {
      setEditing(null)
      return
    }
    void runSave(async () => {
      if (draft.kind === 'task') {
        await updateTask(draft.id, { title: draft.title })
      } else {
        await updateCalendarEvent(draft.id, {
          title: draft.title,
          startTime: draft.startTime || null,
          endTime: draft.endTime || null,
        })
      }
      setEditing((current) => (current === draft ? null : current))
    })
  }

  const deleteEditing = () => {
    const draft = editing
    if (!draft) return
    void runSave(async () => {
      if (draft.kind === 'task') {
        await softDeleteTask(draft.id)
      } else {
        await softDeleteCalendarEvent(draft.id)
      }
      setEditing((current) => (current === draft ? null : current))
    })
  }

  // その日の私的な予定として登録する（今日のタスクには出ず、カレンダーに表示される）
  const addEvent = () => {
    const form = addForm
    if (!form || !form.title.trim()) return
    void runSave(async () => {
      await createCalendarEvent({
        title: form.title,
        startDate: form.date,
        endDate: form.date,
        startTime: form.startTime || null,
        endTime: form.endTime || null,
      })
      setAddForm((current) => (current === form ? null : current))
    })
  }

  const openAddForDate = (date: LocalDate) => {
    setEditing(null)
    setAddForm((current) =>
      current?.date === date
        ? current
        : { date, title: '', startTime: '', endTime: '' },
    )
  }

  // 開始・終了時刻の入力（私的な予定だけ。空のままなら時刻を設定しない）
  const timeFields = (
    startTime: string,
    endTime: string,
    onChange: (startTime: string, endTime: string) => void,
  ) => (
    <div className="week-form-times">
      <label className="week-form-time">
        <span>開始</span>
        <input
          className="ui-input"
          type="time"
          value={startTime}
          onChange={(e) => onChange(e.target.value, endTime)}
          aria-label="開始時刻"
        />
      </label>
      <label className="week-form-time">
        <span>終了</span>
        <input
          className="ui-input"
          type="time"
          value={endTime}
          onChange={(e) => onChange(startTime, e.target.value)}
          aria-label="終了時刻"
        />
      </label>
    </div>
  )

  // タスク・私的な予定のどちらを編集中でも同じフォームを使う
  const editForm = () =>
    editing && (
      <form
        className="week-form"
        onSubmit={(e) => {
          e.preventDefault()
          saveEdit()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setEditing(null)
        }}
      >
        <input
          className="ui-input"
          type="text"
          value={editing.title}
          maxLength={
            editing.kind === 'task'
              ? TASK_TITLE_MAX_LENGTH
              : CALENDAR_EVENT_TITLE_MAX_LENGTH
          }
          onChange={(e) =>
            setEditing({
              ...editing,
              title: e.target.value,
            })
          }
          aria-label="予定の名前"
          autoFocus
        />
        {editing.kind === 'event' &&
          timeFields(editing.startTime, editing.endTime, (startTime, endTime) =>
            setEditing({ ...editing, startTime, endTime }),
          )}
        <div className="week-form-actions">
          <button
            type="submit"
            className="ui-button ui-button-strong"
            disabled={saving || !editing.title.trim()}
          >
            保存
          </button>
          <button
            type="button"
            className="ui-text-button"
            onClick={() => setEditing(null)}
          >
            キャンセル
          </button>
          <button
            type="button"
            className="ui-text-button ui-danger week-form-delete"
            disabled={saving}
            onClick={deleteEditing}
          >
            <Icon name="trash" />
            削除
          </button>
        </div>
      </form>
    )

  return (
    <main className="page week-page">
      <header className="page-header">
        <h1>予定</h1>
        <span className="page-header-meta">
          {formatMonthDay(days[0])} 〜 {formatMonthDay(days[days.length - 1])}
        </span>
      </header>

      {actionError && (
        <p className="ui-error" role="alert">
          {actionError}
        </p>
      )}
      {status === 'loading' && <p className="ui-empty">読み込み中…</p>}
      {status === 'error' && (
        <p className="ui-error" role="alert">
          {errorMessage}
        </p>
      )}

      <ol className="week-days">
        {days.map((date) => {
          const dayTasks = [...tasksOnDate(tasks, date)].sort(
            compareActiveTasks,
          )
          const dayEvents = calendarEventsOnDate(calendarEvents, date)
          const isToday = date === today
          const isPast = date < today
          const isAdding = addForm?.date === date
          const label = formatMonthDay(date)
          const [, month, day] = date.split('-')

          return (
            <li
              key={date}
              className={`week-day${isToday ? ' is-today' : ''}${isPast ? ' is-past' : ''}`}
              aria-current={isToday ? 'date' : undefined}
            >
              <div className="week-day-header">
                <h2 className="week-day-heading">
                  <span className="week-day-date">
                    {Number(month)}/{Number(day)}
                  </span>
                  <span className="week-day-weekday">{weekdayLabel(date)}</span>
                  {isToday && <span className="week-day-today">今日</span>}
                </h2>
                <button
                  type="button"
                  className="ui-icon-button week-day-add"
                  aria-label={`${label}に予定を追加`}
                  title="予定を追加"
                  disabled={isAdding}
                  onClick={() => openAddForDate(date)}
                >
                  <Icon name="plus" />
                </button>
              </div>

              <div className="week-day-body">
                {(dayTasks.length > 0 || dayEvents.length > 0) && (
                  <ul className="week-tasks">
                    {dayTasks.map((task) => {
                      const isEditingThis = isSameCard(
                        editing,
                        date,
                        'task',
                        task.id,
                      )
                      const completed = task.completedAt !== null
                      const deadlineOnly = !isScheduledOn(task, date)
                      return (
                        <li
                          key={`task-${task.id}`}
                          className={`week-task${completed ? ' is-completed' : ''}`}
                        >
                          {isEditingThis ? (
                            editForm()
                          ) : (
                            <button
                              type="button"
                              className="week-task-button"
                              onClick={() =>
                                startEdit(date, 'task', task.id, task.title)
                              }
                            >
                              <span className="week-task-title">
                                {task.title}
                              </span>
                              {deadlineOnly && (
                                <span className="week-task-tag">締切</span>
                              )}
                              {completed && (
                                <span className="ui-visually-hidden">
                                  （完了）
                                </span>
                              )}
                              <span className="ui-visually-hidden">
                                （編集）
                              </span>
                            </button>
                          )}
                        </li>
                      )
                    })}
                    {dayEvents.map((event) => {
                      const isEditingThis = isSameCard(
                        editing,
                        date,
                        'event',
                        event.id,
                      )
                      return (
                        <li key={`event-${event.id}`} className="week-task">
                          {isEditingThis ? (
                            editForm()
                          ) : (
                            <button
                              type="button"
                              className="week-task-button"
                              onClick={() =>
                                startEdit(
                                  date,
                                  'event',
                                  event.id,
                                  event.title,
                                  event.startTime ?? '',
                                  event.endTime ?? '',
                                )
                              }
                            >
                              {formatCalendarEventTime(event) && (
                                <span className="week-task-time">
                                  {formatCalendarEventTime(event)}
                                </span>
                              )}
                              <span className="week-task-title">
                                {event.title}
                              </span>
                              <span className="week-task-tag">予定</span>
                              <span className="ui-visually-hidden">
                                （編集）
                              </span>
                            </button>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}
                {dayTasks.length === 0 &&
                  dayEvents.length === 0 &&
                  !isAdding &&
                  status === 'ready' && <p className="week-empty">予定なし</p>}
                {isAdding && addForm && (
                  <form
                    className="week-form"
                    onSubmit={(e) => {
                      e.preventDefault()
                      addEvent()
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setAddForm(null)
                    }}
                  >
                    <input
                      className="ui-input"
                      type="text"
                      value={addForm.title}
                      maxLength={CALENDAR_EVENT_TITLE_MAX_LENGTH}
                      onChange={(e) =>
                        setAddForm({ ...addForm, title: e.target.value })
                      }
                      placeholder="予定を入力"
                      aria-label={`${label}に追加する予定`}
                      autoFocus
                    />
                    {timeFields(
                      addForm.startTime,
                      addForm.endTime,
                      (startTime, endTime) =>
                        setAddForm({ ...addForm, startTime, endTime }),
                    )}
                    <div className="week-form-actions">
                      <button
                        type="submit"
                        className="ui-button ui-button-strong"
                        disabled={saving || !addForm.title.trim()}
                      >
                        追加
                      </button>
                      <button
                        type="button"
                        className="ui-text-button"
                        onClick={() => setAddForm(null)}
                      >
                        キャンセル
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </li>
          )
        })}
      </ol>
    </main>
  )
}
