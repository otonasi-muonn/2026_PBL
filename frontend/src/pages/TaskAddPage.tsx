import { useRef, useState } from 'react'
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
  getTask,
  softDeleteTask,
  TASK_DESCRIPTION_MAX_LENGTH,
  TASK_TITLE_MAX_LENGTH,
  updateTask,
} from '../lib/taskRepository'
import type { TaskEditFields } from '../lib/taskEdit'
import {
  changedFields,
  editFieldsOf,
  scheduleUpdate,
  withEditedStart,
} from '../lib/taskEdit'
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

/** 編集中の行の下書き。original は編集を始めたときの値 */
type EditDraft = TaskEditFields & {
  id: string
  original: TaskEditFields
}

/** 詳細の中の小タスク追加フォームの下書き */
type ChildAddDraft = {
  parentId: string
  title: string
  description: string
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
  const [description, setDescription] = useState('')
  // タスク開始日の初期値は今日（登録したタスクが「今日のタスク」に表示される）
  const [scheduledStart, setScheduledStart] = useState(() => todayLocalDate())
  const [scheduledEnd, setScheduledEnd] = useState('')
  const [deadline, setDeadline] = useState('')
  const [split, setSplit] = useState<SplitState>({ status: 'idle' })
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [editing, setEditing] = useState<EditDraft | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  // ▼ で開いている親タスクの詳細
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(new Set())
  // 詳細の日付入力の下書き
  const [dateDraft, setDateDraft] = useState<DateDraft>(null)
  // 詳細の中の「小タスクを手動で追加」フォーム
  const [childAdd, setChildAdd] = useState<ChildAddDraft | null>(null)
  // 登録済みの親タスクの AI 分割（分割中に親が削除・キャンセルされたら seq を進めて古い応答を破棄する）
  const [parentSplit, setParentSplit] = useState<ParentSplitState>({
    status: 'idle',
  })
  const parentSplitSeqRef = useRef(0)

  const busy = saving || split.status === 'loading'
  const canSubmit = title.trim() !== '' && !busy

  function handleNewStartChange(nextStart: string) {
    setScheduledStart(nextStart)
    if (nextStart === '') {
      setScheduledEnd('')
    } else if (scheduledEnd !== '' && scheduledEnd < nextStart) {
      setScheduledEnd(nextStart)
    }
  }

  function newParentInput() {
    return {
      title,
      description,
      scheduledStartDate: scheduledStart,
      scheduledEndDate: scheduledEnd,
      deadlineDate: deadline,
    }
  }

  function resetForm() {
    setTitle('')
    setDescription('')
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
    const result = await requestTaskSplit({ title, description })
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

  // 登録済みの親タスクを、あとから AI 分割する
  async function startParentSplit(parent: Task) {
    if (saving || parentSplit.status !== 'idle') return
    const seq = ++parentSplitSeqRef.current
    setListError(null)
    setParentSplit({ status: 'loading', parentId: parent.id })
    expand(parent.id)
    const result = await requestTaskSplit({
      title: parent.title,
      description: parent.description,
    })
    if (parentSplitSeqRef.current !== seq) return
    const latest = await getTask(parent.id)
    if (parentSplitSeqRef.current !== seq) return
    if (!latest || latest.deletedAt !== null) {
      setParentSplit((current) =>
        current.status !== 'idle' && current.parentId === parent.id
          ? { status: 'idle' }
          : current,
      )
      return
    }
    setParentSplit((current) => {
      if (current.status !== 'loading' || current.parentId !== parent.id) {
        return current
      }
      return result.ok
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
          }
    })
  }

  async function confirmParentSplit(parentId: string) {
    if (parentSplit.status !== 'editing' || parentSplit.parentId !== parentId)
      return
    const drafts = parentSplit.drafts
    setSaving(true)
    setListError(null)
    try {
      await addChildTasks(parentId, draftsToTaskInputs(drafts))
      parentSplitSeqRef.current += 1
      setParentSplit({ status: 'idle' })
      expand(parentId)
    } catch (error) {
      setListError(toUserMessage(error))
    } finally {
      setSaving(false)
    }
  }

  // 詳細の日付は入力中は下書きのままにし、フォーカスが外れた／Enter の時点で反映する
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
    const draft = childAdd
    if (!draft || draft.parentId !== parent.id || !draft.title.trim() || saving)
      return
    setSaving(true)
    setListError(null)
    try {
      await addChildTasks(parent.id, [
        {
          title: draft.title,
          description: draft.description,
          origin: 'manual',
        },
      ])
      setChildAdd((current) => (current === draft ? null : current))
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
      setEditing((current) => (current === draft ? null : current))
    } catch (error) {
      setListError(toUserMessage(error))
    }
  }

  async function deleteTask(task: Task) {
    setListError(null)
    if (parentSplit.status !== 'idle' && parentSplit.parentId === task.id) {
      parentSplitSeqRef.current += 1
      setParentSplit({ status: 'idle' })
    }
    try {
      await softDeleteTask(task.id)
      setEditing((current) => {
        if (current === null) return null
        const editingTask = tasks.find((t) => t.id === current.id)
        return current.id === task.id || editingTask?.parentId === task.id
          ? null
          : current
      })
      setExpandedIds((current) => {
        if (!current.has(task.id)) return current
        const next = new Set(current)
        next.delete(task.id)
        return next
      })
      setChildAdd((current) => (current?.parentId === task.id ? null : current))
      setDateDraft((current) => (current?.id === task.id ? null : current))
      setParentSplit((current) => {
        if (current.status !== 'idle' && current.parentId === task.id) {
          parentSplitSeqRef.current += 1
          return { status: 'idle' }
        }
        return current
      })
    } catch (error) {
      setListError(toUserMessage(error))
    }
  }

  function renderTask(
    task: Task,
    childSummary?: { done: number; total: number },
  ) {
    const isParent = task.parentId === null
    const isEditing = editing?.id === task.id
    const schedule = scheduleLabel(task)
    const completed =
      task.completedAt !== null &&
      (!childSummary ||
        childSummary.total === 0 ||
        childSummary.done === childSummary.total)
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
            <textarea
              className="ui-input task-add-edit-description"
              rows={2}
              aria-label={`「${task.title}」の詳細説明を編集`}
              placeholder="詳細説明・手順メモ（任意）"
              value={editing.description}
              maxLength={TASK_DESCRIPTION_MAX_LENGTH}
              onChange={(event) =>
                setEditing({ ...editing, description: event.target.value })
              }
            />
            <div className="task-add-edit-dates">
              <label className="task-add-edit-date">
                タスク開始日
                <input
                  type="date"
                  className="ui-input"
                  value={editing.start}
                  aria-label={`「${task.title}」のタスク開始日`}
                  onChange={(event) =>
                    setEditing(withEditedStart(editing, event.target.value))
                  }
                />
              </label>
              <label className="task-add-edit-date">
                達成予定日
                <input
                  type="date"
                  className="ui-input"
                  value={editing.end}
                  min={editing.start || undefined}
                  aria-label={`「${task.title}」の達成予定日`}
                  onChange={(event) =>
                    setEditing({ ...editing, end: event.target.value })
                  }
                />
              </label>
              <label className="task-add-edit-date">
                完了締め切り
                <input
                  type="date"
                  className="ui-input"
                  value={editing.deadline}
                  aria-label={`「${task.title}」の完了締め切り`}
                  onChange={(event) =>
                    setEditing({ ...editing, deadline: event.target.value })
                  }
                />
              </label>
            </div>
            <div className="task-add-actions">
              <button
                type="submit"
                className="ui-button ui-button-strong task-add-small-button"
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
          <div className="task-add-title-block">
            <span
              className={
                completed ? 'task-add-title completed' : 'task-add-title'
              }
            >
              {task.title}
            </span>
            {task.description && (
              <p className="task-add-description">{task.description}</p>
            )}
          </div>
        )}
        {!isEditing && (
          <div className="task-add-pills">
            {childSummary && childSummary.total > 0 && (
              <span className="ui-pill">
                小タスク {childSummary.done}/{childSummary.total}
              </span>
            )}
            {task.origin === 'ai_split' && (
              <span className="ui-pill">AI分割</span>
            )}
            {completed && <span className="ui-pill">完了</span>}
            {schedule && <span className="ui-pill">{schedule}</span>}
            {task.deadlineDate && (
              <span className="ui-pill">
                締切 {formatMonthDay(task.deadlineDate)}
              </span>
            )}
          </div>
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
    const activeChildAdd = childAdd?.parentId === parent.id ? childAdd : null
    const splitForParent =
      parentSplit.status === 'editing' && parentSplit.parentId === parent.id
        ? parentSplit
        : null
    return (
      <div className="task-add-detail">
        <label className="task-add-detail-date">
          タスク開始日:
          {dateInput(
            parent,
            'start',
            parent.scheduledStartDate,
            'タスク開始日',
          )}
        </label>
        <label className="task-add-detail-date">
          達成予定日:
          {dateInput(parent, 'end', parent.scheduledEndDate, '達成予定日')}
        </label>
        <label className="task-add-detail-date">
          完了締め切り:
          {dateInput(parent, 'deadline', parent.deadlineDate, '完了締め切り')}
        </label>
        {!activeChildAdd && (
          <button
            type="button"
            className="ui-button task-add-small-button task-add-manual-add"
            onClick={() =>
              setChildAdd({ parentId: parent.id, title: '', description: '' })
            }
          >
            ＋ 手動で追加
          </button>
        )}
        {activeChildAdd && (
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
              value={activeChildAdd.title}
              maxLength={TASK_TITLE_MAX_LENGTH}
              onChange={(event) =>
                setChildAdd({ ...activeChildAdd, title: event.target.value })
              }
              autoFocus
            />
            <textarea
              className="ui-input task-add-child-description"
              rows={2}
              aria-label="追加する小タスクの詳細説明"
              placeholder="手順やメモ（任意）"
              value={activeChildAdd.description}
              maxLength={TASK_DESCRIPTION_MAX_LENGTH}
              onChange={(event) =>
                setChildAdd({
                  ...activeChildAdd,
                  description: event.target.value,
                })
              }
            />
            <div className="task-add-child-actions">
              <button
                type="submit"
                className="ui-button ui-button-strong task-add-small-button"
                disabled={!activeChildAdd.title.trim() || saving}
              >
                追加
              </button>
              <button
                type="button"
                className="ui-button task-add-small-button"
                onClick={() => setChildAdd(null)}
              >
                キャンセル
              </button>
            </div>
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
              onCancel={() => {
                parentSplitSeqRef.current += 1
                setParentSplit({ status: 'idle' })
              }}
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
      <header className="page-header">
        <h1>タスク追加</h1>
        <p className="page-lead">
          やりたいことを登録したり、AIで取り組みやすい小タスクに分けたりできます。
        </p>
      </header>

      <form
        className="ui-box task-add-composer"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void addManually()
        }}
      >
        <div className="task-add-entry-row">
          <input
            className="ui-input task-add-entry-input"
            aria-label="タスク・目標"
            placeholder="タスク・目標を入力（例: 英語の小テストに備える）"
            value={title}
            maxLength={TASK_TITLE_MAX_LENGTH}
            disabled={split.status !== 'idle'}
            onChange={(event) => setTitle(event.target.value)}
          />
          <div className="task-add-entry-buttons">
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
        </div>

        <label className="task-add-description-field">
          <span className="task-add-field-label">詳細説明・メモ（任意）</span>
          <textarea
            className="ui-input task-add-description-input"
            rows={2}
            aria-label="詳細説明"
            placeholder="範囲や手順、メモなど（AI分割のヒントにも使われます）"
            value={description}
            maxLength={TASK_DESCRIPTION_MAX_LENGTH}
            disabled={split.status !== 'idle'}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>

        <div className="task-add-fields">
          <label className="task-add-field">
            <span className="task-add-field-label">タスク開始日</span>
            <input
              type="date"
              className="ui-input task-add-meta-input"
              value={scheduledStart}
              disabled={split.status !== 'idle'}
              onChange={(event) => handleNewStartChange(event.target.value)}
            />
          </label>
          <label className="task-add-field">
            <span className="task-add-field-label">達成予定日</span>
            <input
              type="date"
              className="ui-input task-add-meta-input"
              value={scheduledEnd}
              min={scheduledStart || undefined}
              disabled={split.status !== 'idle'}
              onChange={(event) => setScheduledEnd(event.target.value)}
            />
          </label>
          <label className="task-add-field">
            <span className="task-add-field-label">完了締め切り</span>
            <input
              type="date"
              className="ui-input task-add-meta-input"
              value={deadline}
              disabled={split.status !== 'idle'}
              onChange={(event) => setDeadline(event.target.value)}
            />
          </label>
        </div>

        <p className="task-add-help">
          ※
          AI分割やタスク完了の褒め言葉生成ではタスク名・説明がAI処理へ送信されるため、個人情報は入力しないでください。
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
            まだタスクはありません。上のフォームから追加できます。
          </p>
        ) : (
          <ul className="task-add-list" role="list">
            {parents.map((parent) => {
              const children = childrenOf(tasks, parent.id)
              const doneChildren = children.filter(
                (child) => child.completedAt !== null,
              ).length
              return (
                <li
                  key={parent.id}
                  className="task-add-group task-add-parent-box"
                >
                  {renderTask(parent, {
                    done: doneChildren,
                    total: children.length,
                  })}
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
