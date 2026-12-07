import { useEffect, useRef, useState } from 'react'
import { useAppData } from '../hooks/useAppData'
import { useToday } from '../hooks/useToday'
import { toUserMessage } from '../lib/dataErrors'
import { addDays, formatMonthDay } from '../lib/dateUtils'
import {
  createTask,
  softDeleteTask,
  TASK_TITLE_MAX_LENGTH,
  updateTask,
} from '../lib/taskRepository'
import { isScheduledOn, tasksOnDate } from '../lib/taskSelectors'
import type { LocalDate, Task } from '../types/task'
import './WeekPage.css'

// 直近の予定画面。保存されているタスクのうち、予定期間がその日を含むか、
// 締切がその日のタスクを日ごとに表示する（lib/taskSelectors.ts の tasksOnDate()）。

/** どの日のどのタスクのカードか（期間の予定は複数の日に出るため、日付も持つ） */
type CardTarget = { date: LocalDate; taskId: string }

/** 優先度順: 最優先 → 通常 → 最低。優先度が無いタスクは通常として扱う */
function priorityRank(task: Task): number {
  const priority = task.priority ?? 'normal'
  return priority === 'highest' ? 0 : priority === 'lowest' ? 2 : 1
}

/** 列の中の並び（今日のタスクと同じ: 完了は下、未完了の中では優先度順） */
function compareByPriority(a: Task, b: Task): number {
  return (
    Number(a.completedAt !== null) - Number(b.completedAt !== null) ||
    priorityRank(a) - priorityRank(b)
  )
}

function isSameCard(target: CardTarget | null, date: LocalDate, id: string) {
  return target?.date === date && target.taskId === id
}

export default function WeekPage() {
  const { status, tasks, errorMessage } = useAppData()
  const today = useToday()
  // 各列の中身（日付の下）の要素。はみ出したときのスクロールに使う
  const bodyRefs = useRef(new Map<string, HTMLElement>())
  // 表示範囲は「昨日・今日・未来5日間」の7日間（週の区切りは使わない）
  const days = Array.from({ length: 7 }, (_, index) =>
    addDays(today, index - 1),
  )
  // 追加フォーム（どの日に、どの名前で追加するか）
  const [addForm, setAddForm] = useState<{
    date: LocalDate
    title: string
  } | null>(null)
  // 右クリックされたタスクのカード（その場に編集・削除ボタンを出す）
  const [menuTarget, setMenuTarget] = useState<CardTarget | null>(null)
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

  // Esc やカードの外のクリックで、編集・削除ボタンを閉じて元に戻す
  useEffect(() => {
    if (!menuTarget) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuTarget(null)
    }
    const onMouseDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('[data-menu-open="true"]')) {
        setMenuTarget(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('mousedown', onMouseDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('mousedown', onMouseDown)
    }
  }, [menuTarget])

  // 追加フォーム・編集フォーム・編集/削除ボタンが枠の下に出てしまったら、
  // 日付は固定のまま中身だけをスクロールして、枠の中に見せる
  useEffect(() => {
    const key = addForm?.date ?? menuTarget?.date ?? editing?.date
    if (!key) return
    const body = bodyRefs.current.get(key)
    const target = body?.querySelector(
      '.week-add-form, [data-menu-open="true"]',
    )
    target?.scrollIntoView({ block: 'nearest' })
  }, [addForm, menuTarget, editing])

  const startEdit = () => {
    if (!menuTarget) return
    setEditing({
      ...menuTarget,
      title: tasks.find((task) => task.id === menuTarget.taskId)?.title ?? '',
    })
    setMenuTarget(null)
  }

  const saveEdit = () => {
    const draft = editing
    if (!draft || !draft.title.trim()) return
    void runSave(async () => {
      await updateTask(draft.taskId, { title: draft.title })
      setEditing((current) => (current === draft ? null : current))
    })
  }

  const deleteTask = () => {
    if (!menuTarget) return
    const { taskId } = menuTarget
    setMenuTarget(null)
    // 親を削除すると、子も一緒に削除される（論理削除）
    void runSave(async () => {
      await softDeleteTask(taskId)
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

  return (
    <main className="page week-page">
      <h1>今週の予定</h1>
      <p className="ui-note">
        予定日（期間を含む）または締切がその日のタスクを表示します。列の空いているところを右クリックするとその日に予定するタスクを追加でき、タスクを右クリックすると編集・削除できます。
      </p>
      {actionError && (
        <p className="week-error" role="alert">
          {actionError}
        </p>
      )}
      {status === 'loading' && <p className="week-empty">読み込み中…</p>}
      {status === 'error' && (
        <p className="week-error" role="alert">
          {errorMessage}
        </p>
      )}
      <ul className="week-grid" role="list">
        {days.map((date) => {
          const dayTasks = [...tasksOnDate(tasks, date)].sort(compareByPriority)
          const isToday = date === today
          const isAdding = addForm?.date === date
          // フォームや編集/削除ボタンが開いている間は、その高さの分も
          // 件数に数えて表示する文字数を絞り、枠に収まりやすくする
          const effectiveCount =
            dayTasks.length +
            (isAdding ? 3 : 0) +
            (editing?.date === date ? 3 : 0) +
            (menuTarget?.date === date ? 2 : 0)
          const densityClass =
            effectiveCount >= 9
              ? ' week-column-packed'
              : effectiveCount >= 6
                ? ' week-column-crowded'
                : effectiveCount >= 4
                  ? ' week-column-many'
                  : ''

          return (
            <li
              key={date}
              className={`ui-box week-column${densityClass}`}
              aria-current={isToday ? 'date' : undefined}
              onContextMenu={(e) => {
                // タスクのカードの上はカード側のメニュー、入力フォームの上は
                // ブラウザ標準の右クリックメニューを使う
                if (
                  (e.target as HTMLElement).closest(
                    '.week-card, .week-add-form',
                  )
                ) {
                  return
                }
                e.preventDefault()
                setMenuTarget(null)
                setAddForm({ date, title: '' })
              }}
            >
              <h2 className="week-day-heading">
                {formatMonthDay(date)}
                {isToday && <span className="ui-pill">今日</span>}
              </h2>
              <div
                className="week-column-body"
                ref={(el) => {
                  if (el) {
                    bodyRefs.current.set(date, el)
                  } else {
                    bodyRefs.current.delete(date)
                  }
                }}
              >
                {dayTasks.length > 0 && (
                  <ul className="week-tasks" role="list">
                    {dayTasks.map((task) => {
                      const isEditingThis = isSameCard(editing, date, task.id)
                      const isMenuOpen = isSameCard(menuTarget, date, task.id)
                      const completed = task.completedAt !== null
                      // 予定ではなく締切でこの日に出ているタスク
                      const deadlineOnly = !isScheduledOn(task, date)
                      return (
                        <li
                          key={task.id}
                          className={
                            completed
                              ? 'ui-box week-card week-card-completed'
                              : 'ui-box week-card'
                          }
                          data-menu-open={isMenuOpen ? 'true' : undefined}
                          onContextMenu={(e) => {
                            if (isEditingThis) return
                            e.preventDefault()
                            e.stopPropagation()
                            setEditing(null)
                            setMenuTarget({ date, taskId: task.id })
                          }}
                        >
                          {isMenuOpen ? (
                            <>
                              <span className="week-card-title">
                                {task.title}
                              </span>
                              <div className="week-card-actions">
                                <button
                                  type="button"
                                  className="ui-button ui-button-strong"
                                  disabled={saving}
                                  onClick={startEdit}
                                >
                                  編集
                                </button>
                                <button
                                  type="button"
                                  className="ui-button"
                                  disabled={saving}
                                  onClick={deleteTask}
                                >
                                  削除
                                </button>
                              </div>
                            </>
                          ) : isEditingThis && editing ? (
                            <form
                              className="week-add-form week-edit-form"
                              onSubmit={(e) => {
                                e.preventDefault()
                                saveEdit()
                              }}
                            >
                              <input
                                className="ui-input week-add-input"
                                type="text"
                                value={editing.title}
                                maxLength={TASK_TITLE_MAX_LENGTH}
                                onChange={(e) =>
                                  setEditing({
                                    ...editing,
                                    title: e.target.value,
                                  })
                                }
                                aria-label="予定を編集"
                                autoFocus
                              />
                              <div className="week-add-actions">
                                <button
                                  type="submit"
                                  className="ui-button ui-button-strong"
                                  disabled={saving || !editing.title.trim()}
                                >
                                  決定
                                </button>
                                <button
                                  type="button"
                                  className="ui-button"
                                  onClick={() => setEditing(null)}
                                >
                                  キャンセル
                                </button>
                              </div>
                            </form>
                          ) : (
                            <>
                              <span className="week-card-title">
                                {task.title}
                              </span>
                              {deadlineOnly && (
                                <span className="ui-pill week-deadline-pill">
                                  締切
                                </span>
                              )}
                            </>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}
                {dayTasks.length === 0 && !isAdding && status === 'ready' && (
                  <p className="week-empty">予定なし</p>
                )}
                {addForm?.date === date && (
                  <form
                    className="week-add-form"
                    onSubmit={(e) => {
                      e.preventDefault()
                      addTask()
                    }}
                  >
                    <input
                      className="ui-input week-add-input"
                      type="text"
                      value={addForm.title}
                      maxLength={TASK_TITLE_MAX_LENGTH}
                      onChange={(e) =>
                        setAddForm({ ...addForm, title: e.target.value })
                      }
                      placeholder="予定を入力"
                      aria-label="追加する予定"
                      autoFocus
                    />
                    <div className="week-add-actions">
                      <button
                        type="submit"
                        className="ui-button ui-button-strong"
                        disabled={saving || !addForm.title.trim()}
                      >
                        追加
                      </button>
                      <button
                        type="button"
                        className="ui-button"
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
      </ul>
    </main>
  )
}
