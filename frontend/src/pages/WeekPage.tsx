import { useEffect, useRef, useState } from 'react'
import { useAppData } from '../hooks/useAppData'
import { useToday } from '../hooks/useToday'
import {
  CALENDAR_EVENT_TITLE_MAX_LENGTH,
  createCalendarEvent,
  softDeleteCalendarEvent,
  updateCalendarEvent,
} from '../lib/calendarEventRepository'
import { toUserMessage } from '../lib/dataErrors'
import { addDays, formatMonthDay } from '../lib/dateUtils'
import {
  softDeleteTask,
  TASK_TITLE_MAX_LENGTH,
  updateTask,
} from '../lib/taskRepository'
import { isScheduledOn, tasksOnDate } from '../lib/taskSelectors'
import type { CalendarEvent } from '../types/calendarEvent'
import type { LocalDate, Task } from '../types/task'
import './WeekPage.css'

// 直近の予定画面。保存されているタスクのうち、予定期間がその日を含むか、
// 締切がその日のタスクを日ごとに表示する（lib/taskSelectors.ts の tasksOnDate()）。
// 列の空いているところを右クリックして追加するものは、タスクとは別の
// 私的な予定（lib/calendarEventRepository.ts）として保存し、
// 今日のタスクなどのタスク側の画面には表示しない。

/** どの日のどのカードか（期間のものは複数の日に出るため、日付も持つ） */
type CardTarget = {
  date: LocalDate
  kind: 'task' | 'event'
  id: string
}

/** 列に出すカード（タスクと私的な予定を同じ形で並べる） */
type DayItem =
  | { kind: 'task'; id: string; task: Task }
  | { kind: 'event'; id: string; event: CalendarEvent }

function itemTitle(item: DayItem): string {
  return item.kind === 'task' ? item.task.title : item.event.title
}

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
  // 右クリックされたカード（その場に編集・削除ボタンを出す）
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
    const target = menuTarget
    const title =
      target.kind === 'task'
        ? (tasks.find((task) => task.id === target.id)?.title ?? '')
        : (calendarEvents.find((event) => event.id === target.id)?.title ?? '')
    setEditing({ ...target, title })
    setMenuTarget(null)
  }

  const saveEdit = () => {
    const draft = editing
    if (!draft || !draft.title.trim()) return
    void runSave(async () => {
      // タスクの編集はタスク側の保存で、開いている他の画面にも反映される
      if (draft.kind === 'task') {
        await updateTask(draft.id, { title: draft.title })
      } else {
        await updateCalendarEvent(draft.id, { title: draft.title })
      }
      setEditing((current) => (current === draft ? null : current))
    })
  }

  const deleteItem = () => {
    if (!menuTarget) return
    const { kind, id } = menuTarget
    setMenuTarget(null)
    void runSave(async () => {
      if (kind === 'task') {
        // 親を削除すると、子も一緒に削除される（論理削除）
        await softDeleteTask(id)
      } else {
        await softDeleteCalendarEvent(id)
      }
    })
  }

  // その日の私的な予定として登録する（タスクではないので、
  // 今日のタスクなどのタスク側の画面には表示されない）
  const addEvent = () => {
    const form = addForm
    if (!form || !form.title.trim()) return
    void runSave(async () => {
      await createCalendarEvent({
        title: form.title,
        startDate: form.date,
        endDate: form.date,
      })
      setAddForm((current) => (current === form ? null : current))
    })
  }

  return (
    <main className="page week-page">
      <h1>今週の予定</h1>
      <p className="ui-note">
        予定日（期間を含む）または締切がその日のタスクと、その日の私的な予定を表示します。列の空いているところを右クリックするとその日の予定を追加でき（今日のタスクには表示されません）、カードを右クリックすると編集・削除できます。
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
          // 私的な予定は期間（開始日〜終了日）にその日が含まれるものを出す
          const dayEvents = calendarEvents
            .filter((event) => event.startDate <= date && date <= event.endDate)
            .sort((a, b) =>
              a.createdAt === b.createdAt
                ? a.id.localeCompare(b.id)
                : a.createdAt.localeCompare(b.createdAt),
            )
          const dayItems: DayItem[] = [
            ...dayTasks.map((task): DayItem => ({
              kind: 'task',
              id: task.id,
              task,
            })),
            ...dayEvents.map((event): DayItem => ({
              kind: 'event',
              id: event.id,
              event,
            })),
          ]
          const isToday = date === today
          const isAdding = addForm?.date === date
          // フォームや編集/削除ボタンが開いている間は、その高さの分も
          // 件数に数えて表示する文字数を絞り、枠に収まりやすくする
          const effectiveCount =
            dayItems.length +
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
                // カードの上はカード側のメニュー、入力フォームの上は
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
                {dayItems.length > 0 && (
                  <ul className="week-tasks" role="list">
                    {dayItems.map((item) => {
                      const isEditingThis = isSameCard(
                        editing,
                        date,
                        item.kind,
                        item.id,
                      )
                      const isMenuOpen = isSameCard(
                        menuTarget,
                        date,
                        item.kind,
                        item.id,
                      )
                      const completed =
                        item.kind === 'task' && item.task.completedAt !== null
                      // 予定ではなく締切でこの日に出ているタスク
                      const deadlineOnly =
                        item.kind === 'task' && !isScheduledOn(item.task, date)
                      return (
                        <li
                          key={`${item.kind}-${item.id}`}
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
                            setMenuTarget({
                              date,
                              kind: item.kind,
                              id: item.id,
                            })
                          }}
                        >
                          {isMenuOpen ? (
                            <>
                              <span className="week-card-title">
                                {itemTitle(item)}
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
                                  onClick={deleteItem}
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
                                maxLength={
                                  item.kind === 'event'
                                    ? CALENDAR_EVENT_TITLE_MAX_LENGTH
                                    : TASK_TITLE_MAX_LENGTH
                                }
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
                                {itemTitle(item)}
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
                {dayItems.length === 0 && !isAdding && status === 'ready' && (
                  <p className="week-empty">予定なし</p>
                )}
                {addForm?.date === date && (
                  <form
                    className="week-add-form"
                    onSubmit={(e) => {
                      e.preventDefault()
                      addEvent()
                    }}
                  >
                    <input
                      className="ui-input week-add-input"
                      type="text"
                      value={addForm.title}
                      maxLength={CALENDAR_EVENT_TITLE_MAX_LENGTH}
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
