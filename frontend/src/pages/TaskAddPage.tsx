import { useState } from 'react'
import SplitCandidateEditor from '../components/SplitCandidateEditor'
import { useAppData } from '../hooks/useAppData'
import { requestTaskSplit } from '../lib/api'
import { toUserMessage } from '../lib/dataErrors'
import { formatMonthDay, isLocalDate, todayLocalDate } from '../lib/dateUtils'
import type { CandidateDraft } from '../lib/splitCandidates'
import {
  draftsFromSplit,
  draftsToTaskInputs,
  splitFailureMessage,
} from '../lib/splitCandidates'
import {
  addChildTasks,
  createTask,
  createTaskWithChildren,
  softDeleteTask,
  TASK_TITLE_MAX_LENGTH,
  updateTask,
} from '../lib/taskRepository'
import type { TaskUpdate } from '../lib/taskRepository'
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

/** 登録済みの親タスクの AI 分割（新規登録用の SplitState とは別に持つ） */
type ParentSplitState =
  | { status: 'idle' }
  | { status: 'loading'; parentId: string }
  | {
      status: 'editing'
      parentId: string
      drafts: CandidateDraft[]
      /** AI 分割に失敗したときの説明 */
      failureMessage: string | null
    }

type DateField = 'start' | 'end' | 'deadline'

/** 詳細の日付入力の下書き。入力中は保持し、確定したときだけ反映する */
type DateDraft = { id: string; field: DateField; value: string } | null

/** 予定の開始日・終了日を 1 つ変えたときの更新内容（今日のタスクと同じ。開始日と終了日の前後が逆にならないようにそろえる） */
function scheduleUpdate(
  task: Task,
  field: 'start' | 'end',
  date: string | null,
): TaskUpdate {
  const start = task.scheduledStartDate
  const end = task.scheduledEndDate
  if (field === 'start') {
    // 予定日を消したら予定なし。終了日より後にしたら単一日の予定にする
    if (date === null)
      return { scheduledStartDate: null, scheduledEndDate: null }
    return {
      scheduledStartDate: date,
      scheduledEndDate: end === null || end < date ? date : end,
    }
  }
  // 終了日を消したら開始日だけの単一日の予定にする
  if (date === null)
    return { scheduledStartDate: start, scheduledEndDate: start }
  return {
    scheduledStartDate: start === null || start > date ? date : start,
    scheduledEndDate: date,
  }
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
  // ▼ で開いている親タスクの詳細（今日のタスクと同じ形）
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(new Set())
  // 詳細の日付入力の下書き
  const [dateDraft, setDateDraft] = useState<DateDraft>(null)
  // 詳細の中の「手動で追加」フォーム
  const [addingChildForId, setAddingChildForId] = useState<string | null>(null)
  const [newChildTitle, setNewChildTitle] = useState('')
  // 登録済みの親タスクの AI 分割
  const [parentSplit, setParentSplit] = useState<ParentSplitState>({
    status: 'idle',
  })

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

  function toggleExpanded(id: string) {
    setExpandedIds((current) => {
      const next = new Set(current)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  function expand(id: string) {
    setExpandedIds((current) => new Set(current).add(id))
  }

  // 登録済みの親タスクを、あとから AI 分割する（新規登録の startSplit と同じ
  // requestTaskSplit を使い、候補は SplitCandidateEditor で確かめてから保存する）
  async function startParentSplit(parent: Task) {
    if (saving || parentSplit.status !== 'idle') return
    setListError(null)
    setParentSplit({ status: 'loading', parentId: parent.id })
    // 候補が出たら詳細の中で確かめられるよう、詳細を開いておく
    expand(parent.id)
    const result = await requestTaskSplit({
      title: parent.title,
      description: parent.description,
    })
    setParentSplit(
      result.ok
        ? {
            status: 'editing',
            parentId: parent.id,
            drafts: draftsFromSplit(result.subtasks),
            failureMessage: null,
          }
        : {
            status: 'editing',
            parentId: parent.id,
            drafts: [],
            failureMessage: splitFailureMessage(result.reason, false),
          },
    )
  }

  async function confirmParentSplit(parentId: string) {
    if (parentSplit.status !== 'editing' || parentSplit.parentId !== parentId)
      return
    const drafts = parentSplit.drafts
    setSaving(true)
    setListError(null)
    try {
      await addChildTasks(parentId, draftsToTaskInputs(drafts))
      setParentSplit({ status: 'idle' })
      expand(parentId)
    } catch (error) {
      setListError(toUserMessage(error))
    } finally {
      setSaving(false)
    }
  }

  // 詳細の日付は入力中は下書きのままにし、フォーカスが外れた／Enter の時点で
  // 完全な日付（または空欄＝クリア）になっている場合だけ反映する（今日のタスクと同じ）
  async function commitDate(parent: Task) {
    const draft = dateDraft
    if (!draft || draft.id !== parent.id) return
    setDateDraft(null)
    if (draft.value !== '' && !isLocalDate(draft.value)) return
    const date = draft.value === '' ? null : draft.value
    setListError(null)
    try {
      if (draft.field === 'deadline') {
        if (date === parent.deadlineDate) return
        await updateTask(parent.id, { deadlineDate: date })
        return
      }
      const update = scheduleUpdate(parent, draft.field, date)
      if (
        update.scheduledStartDate === parent.scheduledStartDate &&
        update.scheduledEndDate === parent.scheduledEndDate
      ) {
        return
      }
      await updateTask(parent.id, update)
    } catch (error) {
      setListError(toUserMessage(error))
    }
  }

  function dateInput(
    parent: Task,
    field: DateField,
    value: string | null,
    label: string,
  ) {
    return (
      <input
        type="date"
        className="ui-input task-add-meta-input"
        aria-label={`「${parent.title}」の${label}`}
        value={
          dateDraft?.id === parent.id && dateDraft.field === field
            ? dateDraft.value
            : (value ?? '')
        }
        onChange={(event) =>
          setDateDraft({ id: parent.id, field, value: event.target.value })
        }
        onBlur={() => void commitDate(parent)}
        onKeyDown={(event) => {
          // Enter ではフォーカスを外し、onBlur で反映する（二重に保存しないため）
          if (event.key === 'Enter') {
            event.preventDefault()
            event.currentTarget.blur()
          }
        }}
      />
    )
  }

  // 詳細の中から小タスクを手動で追加する（既存の子は変えない）
  async function addChild(parent: Task) {
    const trimmedTitle = newChildTitle.trim()
    if (!trimmedTitle || saving) return
    setSaving(true)
    setListError(null)
    try {
      await addChildTasks(parent.id, [
        { title: trimmedTitle, origin: 'manual' },
      ])
      setAddingChildForId(null)
      setNewChildTitle('')
    } catch (error) {
      setListError(toUserMessage(error))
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
      // 削除したタスクの詳細・手動追加・AI 分割の下書きも閉じる
      setExpandedIds((current) => {
        if (!current.has(task.id)) return current
        const next = new Set(current)
        next.delete(task.id)
        return next
      })
      setAddingChildForId((current) => (current === task.id ? null : current))
      setDateDraft((current) => (current?.id === task.id ? null : current))
      setParentSplit((current) =>
        current.status !== 'idle' && current.parentId === task.id
          ? { status: 'idle' }
          : current,
      )
    } catch (error) {
      setListError(toUserMessage(error))
    }
  }

  function renderTask(task: Task) {
    const isParent = task.parentId === null
    const isEditing = editing?.id === task.id
    const schedule = scheduleLabel(task)
    const completed = task.completedAt !== null
    const isExpanded = isParent && expandedIds.has(task.id)
    const isParentSplitting =
      parentSplit.status === 'loading' && parentSplit.parentId === task.id
    return (
      <div
        className={
          isParent ? 'task-add-row task-add-row-parent' : 'task-add-row'
        }
      >
        {isParent && (
          <button
            type="button"
            className="task-add-toggle"
            aria-expanded={isExpanded}
            aria-label={`「${task.title}」の詳細を${isExpanded ? '閉じる' : '開く'}`}
            onClick={() => toggleExpanded(task.id)}
          >
            {isExpanded ? '▲' : '▼'}
          </button>
        )}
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
          {isParent && !isEditing && (
            <button
              type="button"
              className="ui-button ui-button-strong task-add-small-button"
              aria-label={`「${task.title}」をAI分割`}
              disabled={saving || parentSplit.status !== 'idle'}
              onClick={() => void startParentSplit(task)}
            >
              {isParentSplitting ? '分割中…' : 'AI分割'}
            </button>
          )}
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

  function renderDetail(parent: Task, children: Task[]) {
    const isAddingChild = addingChildForId === parent.id
    // この親の AI 分割の候補（編集中のときだけ出す）
    const splitForParent =
      parentSplit.status === 'editing' && parentSplit.parentId === parent.id
        ? parentSplit
        : null
    return (
      <div className="task-add-detail">
        <label className="task-add-detail-date">
          予定:
          {dateInput(parent, 'start', parent.scheduledStartDate, '予定日')}
        </label>
        <label className="task-add-detail-date">
          〜{dateInput(parent, 'end', parent.scheduledEndDate, '予定の終了日')}
        </label>
        <label className="task-add-detail-date">
          締切:
          {dateInput(parent, 'deadline', parent.deadlineDate, '締め切り')}
        </label>
        {!isAddingChild && (
          <button
            type="button"
            className="ui-button task-add-small-button task-add-manual-add"
            onClick={() => {
              setAddingChildForId(parent.id)
              setNewChildTitle('')
            }}
          >
            手動で追加
          </button>
        )}
        {isAddingChild && (
          <form
            className="task-add-child-form"
            onSubmit={(event) => {
              event.preventDefault()
              void addChild(parent)
            }}
          >
            <input
              className="ui-input task-add-child-input"
              aria-label="追加する小タスク"
              placeholder="小タスクを入力"
              value={newChildTitle}
              maxLength={TASK_TITLE_MAX_LENGTH}
              onChange={(event) => setNewChildTitle(event.target.value)}
              autoFocus
            />
            <button
              type="submit"
              className="ui-button ui-button-strong task-add-small-button"
              disabled={!newChildTitle.trim() || saving}
            >
              追加
            </button>
            <button
              type="button"
              className="ui-button task-add-small-button"
              onClick={() => {
                setAddingChildForId(null)
                setNewChildTitle('')
              }}
            >
              キャンセル
            </button>
          </form>
        )}
        {splitForParent && (
          <div className="task-add-split">
            <SplitCandidateEditor
              drafts={splitForParent.drafts}
              failureMessage={splitForParent.failureMessage}
              busy={saving}
              allowEmpty={false}
              confirmLabel="小タスクとして追加"
              onChange={(drafts) =>
                setParentSplit({ ...splitForParent, drafts })
              }
              onConfirm={() => void confirmParentSplit(parent.id)}
              onCancel={() => setParentSplit({ status: 'idle' })}
            />
          </div>
        )}
        {children.length > 0 && (
          <ul className="task-add-subtasks" role="list">
            {children.map((child) => (
              <li key={child.id}>{renderTask(child)}</li>
            ))}
          </ul>
        )}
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
          「AI分割」を押すと、タスク名がAIの処理のためにサーバーへ送信されます。個人情報や機密情報は入力しないでください。分割の結果は候補として表示され、確定するまで保存されません。登録したタスクの
          ▼ を開くと、締切の変更・小タスクの手動追加・登録済みタスクの AI
          分割ができます。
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
                <li
                  key={parent.id}
                  className="task-add-group task-add-parent-box"
                >
                  {renderTask(parent)}
                  {expandedIds.has(parent.id) && renderDetail(parent, children)}
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </main>
  )
}
