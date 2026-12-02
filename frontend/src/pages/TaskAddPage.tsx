import { useState } from 'react'
import SplitCandidateEditor from '../components/SplitCandidateEditor'
import { useAppData } from '../hooks/useAppData'
import { requestTaskSplit } from '../lib/api'
import { toUserMessage } from '../lib/dataErrors'
import { formatMonthDay, todayLocalDate } from '../lib/dateUtils'
import type { CandidateDraft } from '../lib/splitCandidates'
import {
  draftsFromSplit,
  draftsToTaskInputs,
  splitFailureMessage,
} from '../lib/splitCandidates'
import {
  createTask,
  createTaskWithChildren,
  softDeleteTask,
  TASK_TITLE_MAX_LENGTH,
  updateTask,
} from '../lib/taskRepository'
import type { TaskEditFields } from '../lib/taskEdit'
import { changedFields, editFieldsOf, withEditedStart } from '../lib/taskEdit'
import { childrenOf, topLevelTasks } from '../lib/taskSelectors'
import type { Task } from '../types/task'
import './TaskAddPage.css'

// タスクの登録と一覧。データは IndexedDB に保存し、他の画面と共有する。

type SplitState =
  | { status: 'idle' }
  | { status: 'loading' }
  | {
      status: 'editing'
      drafts: CandidateDraft[]
      /** AI 分割に失敗したときの説明 */
      failureMessage: string | null
    }

/** 編集中の行の下書き。original は編集を始めたときの値 */
type EditDraft = TaskEditFields & {
  id: string
  original: TaskEditFields
}

function scheduleLabel(task: Task): string | null {
  const { scheduledStartDate: start, scheduledEndDate: end } = task
  if (start === null || end === null) return null
  if (start === end) return `予定 ${formatMonthDay(start)}`
  return `予定 ${formatMonthDay(start)}〜${formatMonthDay(end)}`
}

export default function TaskAddPage() {
  const { status, tasks, errorMessage } = useAppData()
  const [title, setTitle] = useState('')
  // 予定日の初期値は今日（登録したタスクが「今日のタスク」に表示される）
  const [scheduledStart, setScheduledStart] = useState(() => todayLocalDate())
  const [scheduledEnd, setScheduledEnd] = useState('')
  const [deadline, setDeadline] = useState('')
  const [split, setSplit] = useState<SplitState>({ status: 'idle' })
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [editing, setEditing] = useState<EditDraft | null>(null)
  const [listError, setListError] = useState<string | null>(null)

  const busy = saving || split.status === 'loading'
  const canSubmit = title.trim() !== '' && !busy

  function newParentInput() {
    return {
      title,
      scheduledStartDate: scheduledStart,
      scheduledEndDate: scheduledEnd,
      deadlineDate: deadline,
    }
  }

  function resetForm() {
    setTitle('')
    setScheduledStart(todayLocalDate())
    setScheduledEnd('')
    setDeadline('')
    setSplit({ status: 'idle' })
  }

  async function addManually() {
    if (!canSubmit) return
    setSaving(true)
    setFormError(null)
    try {
      await createTask(newParentInput())
      resetForm()
    } catch (error) {
      setFormError(toUserMessage(error))
    } finally {
      setSaving(false)
    }
  }

  async function startSplit() {
    if (!canSubmit) return
    setFormError(null)
    setSplit({ status: 'loading' })
    const result = await requestTaskSplit({ title })
    setSplit(
      result.ok
        ? {
            status: 'editing',
            drafts: draftsFromSplit(result.subtasks),
            failureMessage: null,
          }
        : {
            status: 'editing',
            drafts: [],
            failureMessage: splitFailureMessage(result.reason, true),
          },
    )
  }

  async function confirmSplit(drafts: CandidateDraft[]) {
    setSaving(true)
    setFormError(null)
    try {
      await createTaskWithChildren(newParentInput(), draftsToTaskInputs(drafts))
      resetForm()
    } catch (error) {
      setFormError(toUserMessage(error))
    } finally {
      setSaving(false)
    }
  }

  function startEdit(task: Task) {
    setListError(null)
    const fields = editFieldsOf(task)
    setEditing({ ...fields, id: task.id, original: fields })
  }

  async function saveEdit() {
    if (!editing || !editing.title.trim()) return
    const draft = editing
    setListError(null)
    try {
      const update = changedFields(draft.original, draft)
      if (Object.keys(update).length > 0) await updateTask(draft.id, update)
      // 保存している間に入力し直したり、別の編集を始めたりしていたら、そちらは閉じない
      setEditing((current) => (current === draft ? null : current))
    } catch (error) {
      setListError(toUserMessage(error))
    }
  }

  async function deleteTask(task: Task) {
    setListError(null)
    try {
      // 親を削除すると、子も一緒に削除される（論理削除）
      await softDeleteTask(task.id)
      // 編集中のタスク自身、またはその親を削除したら編集をやめる
      setEditing((current) => {
        if (current === null) return null
        const editingTask = tasks.find((t) => t.id === current.id)
        return current.id === task.id || editingTask?.parentId === task.id
          ? null
          : current
      })
    } catch (error) {
      setListError(toUserMessage(error))
    }
  }

  function renderTask(task: Task) {
    const isEditing = editing?.id === task.id
    const schedule = scheduleLabel(task)
    const completed = task.completedAt !== null
    return (
      <div className="task-add-row">
        {isEditing && editing ? (
          <form
            className="task-add-edit-form"
            onSubmit={(event) => {
              event.preventDefault()
              void saveEdit()
            }}
          >
            <input
              className="ui-input task-add-edit-input"
              aria-label="タスク名を編集"
              value={editing.title}
              maxLength={TASK_TITLE_MAX_LENGTH}
              onChange={(event) =>
                setEditing({ ...editing, title: event.target.value })
              }
              autoFocus
            />
            <div className="task-add-edit-dates">
              <label className="task-add-edit-date">
                予定
                <input
                  type="date"
                  className="ui-input"
                  value={editing.start}
                  aria-label={`「${task.title}」の予定日`}
                  onChange={(event) =>
                    setEditing(withEditedStart(editing, event.target.value))
                  }
                />
              </label>
              <label className="task-add-edit-date">
                〜
                <input
                  type="date"
                  className="ui-input"
                  value={editing.end}
                  min={editing.start || undefined}
                  aria-label={`「${task.title}」の予定の終了日`}
                  onChange={(event) =>
                    setEditing({ ...editing, end: event.target.value })
                  }
                />
              </label>
              <label className="task-add-edit-date">
                締切
                <input
                  type="date"
                  className="ui-input"
                  value={editing.deadline}
                  aria-label={`「${task.title}」の締め切り`}
                  onChange={(event) =>
                    setEditing({ ...editing, deadline: event.target.value })
                  }
                />
              </label>
            </div>
            <div className="task-add-actions">
              <button
                type="submit"
                className="ui-button task-add-small-button"
                aria-label={`「${task.title}」の変更を決定`}
                disabled={!editing.title.trim()}
              >
                決定
              </button>
              <button
                type="button"
                className="ui-button task-add-small-button"
                aria-label={`「${task.title}」の編集をキャンセル`}
                onClick={() => setEditing(null)}
              >
                キャンセル
              </button>
            </div>
          </form>
        ) : (
          <span
            className={
              completed ? 'task-add-title completed' : 'task-add-title'
            }
          >
            {task.title}
          </span>
        )}
        {task.origin === 'ai_split' && <span className="ui-pill">AI分割</span>}
        {completed && <span className="ui-pill">完了</span>}
        {schedule && <span className="ui-pill">{schedule}</span>}
        {task.deadlineDate && (
          <span className="ui-pill">
            締切 {formatMonthDay(task.deadlineDate)}
          </span>
        )}
        <div className="task-add-actions">
          {!isEditing && (
            <button
              type="button"
              className="ui-button task-add-small-button"
              aria-label={`「${task.title}」を編集`}
              onClick={() => startEdit(task)}
            >
              編集
            </button>
          )}
          <button
            type="button"
            className="ui-button task-add-small-button"
            aria-label={`「${task.title}」を削除`}
            onClick={() => void deleteTask(task)}
          >
            削除
          </button>
        </div>
      </div>
    )
  }

  const parents = topLevelTasks(tasks)

  return (
    <main className="page task-add-page">
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void addManually()
        }}
      >
        <div className="task-add-header">
          <h1>タスク追加</h1>
          <div className="task-add-fields">
            <label className="task-add-field">
              <span className="task-add-field-label">予定日</span>
              <input
                type="date"
                className="ui-input task-add-meta-input"
                value={scheduledStart}
                onChange={(event) => setScheduledStart(event.target.value)}
              />
            </label>
            <label className="task-add-field">
              <span className="task-add-field-label">終了日（期間のとき）</span>
              <input
                type="date"
                className="ui-input task-add-meta-input"
                value={scheduledEnd}
                min={scheduledStart || undefined}
                onChange={(event) => setScheduledEnd(event.target.value)}
              />
            </label>
            <label className="task-add-field">
              <span className="task-add-field-label">締め切り</span>
              <input
                type="date"
                className="ui-input task-add-meta-input"
                value={deadline}
                onChange={(event) => setDeadline(event.target.value)}
              />
            </label>
          </div>
        </div>
        <p className="ui-note">
          登録したタスクはこの端末のブラウザに保存され、今日のタスク・今週の予定・カレンダーにも表示されます。予定日を入れたタスクは、その日の「今日のタスク」に並びます。
        </p>
        <div className="task-add-row">
          <input
            className="ui-input task-add-entry-input"
            aria-label="タスク・目標"
            placeholder="タスク・目標を入力（例: 英語の小テストに備える）"
            value={title}
            maxLength={TASK_TITLE_MAX_LENGTH}
            disabled={split.status !== 'idle'}
            onChange={(event) => setTitle(event.target.value)}
          />
          <button
            type="submit"
            className="ui-button"
            disabled={!canSubmit || split.status !== 'idle'}
          >
            手動で追加
          </button>
          <button
            type="button"
            className="ui-button ui-button-strong"
            disabled={!canSubmit || split.status !== 'idle'}
            onClick={() => void startSplit()}
          >
            {split.status === 'loading' ? '分割中…' : 'AI分割'}
          </button>
        </div>
        <p className="task-add-help">
          「AI分割」を押すと、タスク名がAIの処理のためにサーバーへ送信されます。個人情報や機密情報は入力しないでください。分割の結果は候補として表示され、確定するまで保存されません。
        </p>
        {formError && (
          <p className="task-add-error" role="alert">
            {formError}
          </p>
        )}
      </form>

      {split.status === 'editing' && (
        <div className="task-add-split">
          <SplitCandidateEditor
            drafts={split.drafts}
            failureMessage={split.failureMessage}
            busy={saving}
            allowEmpty
            confirmLabel={
              split.drafts.length > 0
                ? '親タスクと小タスクを登録'
                : '親タスクだけ登録'
            }
            onChange={(drafts) => setSplit({ ...split, drafts })}
            onConfirm={() => void confirmSplit(split.drafts)}
            onCancel={() => setSplit({ status: 'idle' })}
          />
        </div>
      )}

      <section aria-labelledby="task-add-list-heading">
        <h2 id="task-add-list-heading" className="task-add-section-title">
          登録したタスク
        </h2>
        {listError && (
          <p className="task-add-error" role="alert">
            {listError}
          </p>
        )}
        {status === 'loading' ? (
          <p className="task-add-empty">読み込み中…</p>
        ) : status === 'error' ? (
          <p className="task-add-error" role="alert">
            {errorMessage}
          </p>
        ) : parents.length === 0 ? (
          <p className="task-add-empty">
            まだタスクはありません。上の入力欄から追加できます。
          </p>
        ) : (
          <ul className="task-add-list" role="list">
            {parents.map((parent) => {
              const children = childrenOf(tasks, parent.id)
              return (
                <li key={parent.id} className="task-add-group">
                  {renderTask(parent)}
                  {children.length > 0 && (
                    <ul className="task-add-subtasks" role="list">
                      {children.map((child) => (
                        <li key={child.id}>{renderTask(child)}</li>
                      ))}
                    </ul>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </main>
  )
}
