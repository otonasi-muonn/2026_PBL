import { useState } from 'react'
import Icon from '../components/Icon'
import { useAppData } from '../hooks/useAppData'
import { useToday } from '../hooks/useToday'
import { toUserMessage } from '../lib/dataErrors'
import { addDays, formatMonthDay, weekdayLabel } from '../lib/dateUtils'
import {
  createTask,
  softDeleteTask,
  TASK_TITLE_MAX_LENGTH,
  updateTask,
} from '../lib/taskRepository'
import {
  compareActiveTasks,
  isScheduledOn,
  priorityOf,
  tasksOnDate,
} from '../lib/taskSelectors'
import type { LocalDate } from '../types/task'
import './WeekPage.css'

// 直近7日間の予定画面。昨日・今日・未来5日間の各日について、
// 予定期間がその日を含むか、締切がその日のタスクを表示する。
// 広い画面では 7 列、狭い画面では日ごとの縦の一覧にする（WeekPage.css のコンテナクエリ）。

/** どの日のどのタスクか（期間の予定は複数の日に出るため、日付も持つ） */
type CardTarget = { date: LocalDate; taskId: string }

function isSameCard(target: CardTarget | null, date: LocalDate, id: string) {
  return target?.date === date && target.taskId === id
}

export default function WeekPage() {
  const { status, tasks, errorMessage } = useAppData()
  const today = useToday()
  // 表示範囲は「昨日・今日・未来5日間」の7日間（週の区切りは使わない）
  const days = Array.from({ length: 7 }, (_, index) =>
    addDays(today, index - 1),
  )
  // 追加フォーム（どの日に、どの名前で追加するか）
  const [addForm, setAddForm] = useState<{
    date: LocalDate
    title: string
  } | null>(null)
  // 押した予定をその場で編集する
  const [editing, setEditing] = useState<
    (CardTarget & { title: string }) | null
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

  const startEdit = (date: LocalDate, taskId: string, title: string) => {
    setAddForm(null)
    setEditing({ date, taskId, title })
  }

  const saveEdit = () => {
    const draft = editing
    if (!draft || !draft.title.trim()) return
    const original = tasks.find((task) => task.id === draft.taskId)
    if (original && original.title === draft.title.trim()) {
      setEditing(null)
      return
    }
    void runSave(async () => {
      await updateTask(draft.taskId, { title: draft.title })
      setEditing((current) => (current === draft ? null : current))
    })
  }

  const deleteTask = () => {
    const draft = editing
    if (!draft) return
    void runSave(async () => {
      await softDeleteTask(draft.taskId)
      setEditing((current) => (current === draft ? null : current))
    })
  }

  // その日を予定日とするタスクとして登録する（他の画面にも表示される）
  const addTask = () => {
    const form = addForm
    if (!form || !form.title.trim()) return
    void runSave(async () => {
      await createTask({
        title: form.title,
        scheduledStartDate: form.date,
        scheduledEndDate: form.date,
      })
      setAddForm((current) => (current === form ? null : current))
    })
  }

  const openAddForDate = (date: LocalDate) => {
    setEditing(null)
    setAddForm((current) =>
      current?.date === date ? current : { date, title: '' },
    )
  }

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
                {dayTasks.length > 0 && (
                  <ul className="week-tasks">
                    {dayTasks.map((task) => {
                      const isEditingThis = isSameCard(editing, date, task.id)
                      const completed = task.completedAt !== null
                      const highest =
                        priorityOf(task) === 'highest' && !completed
                      const deadlineOnly = !isScheduledOn(task, date)
                      return (
                        <li
                          key={task.id}
                          className={`week-task${completed ? ' is-completed' : ''}${highest ? ' is-highest' : ''}`}
                        >
                          {isEditingThis && editing ? (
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
                                maxLength={TASK_TITLE_MAX_LENGTH}
                                onChange={(e) =>
                                  setEditing({
                                    ...editing,
                                    title: e.target.value,
                                  })
                                }
                                aria-label="予定の名前"
                                autoFocus
                              />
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
                                  onClick={deleteTask}
                                >
                                  <Icon name="trash" />
                                  削除
                                </button>
                              </div>
                            </form>
                          ) : (
                            <button
                              type="button"
                              className="week-task-button"
                              onClick={() =>
                                startEdit(date, task.id, task.title)
                              }
                            >
                              {highest && (
                                <span className="week-task-star">
                                  <Icon name="star" filled />
                                  <span className="ui-visually-hidden">
                                    最優先
                                  </span>
                                </span>
                              )}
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
                  </ul>
                )}
                {dayTasks.length === 0 && !isAdding && status === 'ready' && (
                  <p className="week-empty">予定なし</p>
                )}
                {isAdding && addForm && (
                  <form
                    className="week-form"
                    onSubmit={(e) => {
                      e.preventDefault()
                      addTask()
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setAddForm(null)
                    }}
                  >
                    <input
                      className="ui-input"
                      type="text"
                      value={addForm.title}
                      maxLength={TASK_TITLE_MAX_LENGTH}
                      onChange={(e) =>
                        setAddForm({ ...addForm, title: e.target.value })
                      }
                      placeholder="予定を入力"
                      aria-label={`${label}に追加する予定`}
                      autoFocus
                    />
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
