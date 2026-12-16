import { useRef, useState } from 'react'
import Icon from '../components/Icon'
import SplitCandidateEditor from '../components/SplitCandidateEditor'
import { useAppData } from '../hooks/useAppData'
import { useToday } from '../hooks/useToday'
import { requestTaskSplit } from '../lib/api'
import { toUserMessage } from '../lib/dataErrors'
import {
  formatRelativeDay,
  isLocalDate,
  todayLocalDate,
} from '../lib/dateUtils'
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
import { childrenOf, priorityOf, topLevelTasks } from '../lib/taskSelectors'
import type { LocalDate, Task } from '../types/task'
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

/** 予定と締切の要約（例: 予定 今日〜12/18(金)・締切 12/19(土)）。どちらも無ければ空文字 */
function summarizeDates(
  start: string,
  end: string,
  deadline: string,
  today: LocalDate,
): string {
  const parts: string[] = []
  if (isLocalDate(start)) {
    const from = formatRelativeDay(start, today)
    parts.push(
      isLocalDate(end) && end !== start
        ? `予定 ${from}〜${formatRelativeDay(end, today)}`
        : `予定 ${from}`,
    )
  }
  if (isLocalDate(deadline)) {
    parts.push(`締切 ${formatRelativeDay(deadline, today)}`)
  }
  return parts.join('・')
}

function dateSummary(task: Task, today: LocalDate): string {
  return summarizeDates(
    task.scheduledStartDate ?? '',
    task.scheduledEndDate ?? '',
    task.deadlineDate ?? '',
    today,
  )
}

export default function TaskAddPage() {
  const { status, tasks, errorMessage } = useAppData()
  const today = useToday()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  // タスク開始日の初期値は今日（登録したタスクが「今日のタスク」に表示される）
  const [scheduledStart, setScheduledStart] = useState(() => todayLocalDate())
  const [scheduledEnd, setScheduledEnd] = useState('')
  const [deadline, setDeadline] = useState('')
  // 日付の入力欄は、要約を押したときだけ開く（既定は「今日」から）
  const [showDates, setShowDates] = useState(false)
  const [split, setSplit] = useState<SplitState>({ status: 'idle' })
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  // 追加したことを伝える（新しいタスクは一覧の末尾に入り、画面外になることがあるため）
  const [addedTitle, setAddedTitle] = useState<string | null>(null)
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

  const newDateSummary = summarizeDates(
    scheduledStart,
    scheduledEnd,
    deadline,
    today,
  )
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
    setShowDates(false)
    setSplit({ status: 'idle' })
  }

  async function addManually() {
    if (!canSubmit) return
    setSaving(true)
    setFormError(null)
    try {
      const created = await createTask(newParentInput())
      resetForm()
      setAddedTitle(created.title)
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
      const { parent } = await createTaskWithChildren(
        newParentInput(),
        draftsToTaskInputs(drafts),
      )
      resetForm()
      setAddedTitle(parent.title)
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
        className="ui-input task-add-date-input"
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

  function renderEditForm(task: Task, withDates: boolean) {
    if (!editing) return null
    return (
      <form
        className="task-add-edit-form"
        onSubmit={(event) => {
          event.preventDefault()
          void saveEdit()
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setEditing(null)
        }}
      >
        <input
          className="ui-input"
          aria-label="タスク名"
          value={editing.title}
          maxLength={TASK_TITLE_MAX_LENGTH}
          onChange={(event) =>
            setEditing({ ...editing, title: event.target.value })
          }
          autoFocus
        />
        <textarea
          className="ui-input"
          rows={2}
          aria-label="メモ"
          placeholder="メモ（任意）"
          value={editing.description}
          maxLength={TASK_DESCRIPTION_MAX_LENGTH}
          onChange={(event) =>
            setEditing({ ...editing, description: event.target.value })
          }
        />
        {withDates && (
          <div className="task-add-date-grid">
            <label className="task-add-date-field">
              <span>開始日</span>
              <input
                type="date"
                className="ui-input"
                value={editing.start}
                aria-label={`「${task.title}」の開始日`}
                onChange={(event) =>
                  setEditing(withEditedStart(editing, event.target.value))
                }
              />
            </label>
            <label className="task-add-date-field">
              <span>終了日</span>
              <input
                type="date"
                className="ui-input"
                value={editing.end}
                min={editing.start || undefined}
                aria-label={`「${task.title}」の終了日`}
                onChange={(event) =>
                  setEditing({ ...editing, end: event.target.value })
                }
              />
            </label>
            <label className="task-add-date-field">
              <span>締切日</span>
              <input
                type="date"
                className="ui-input"
                value={editing.deadline}
                aria-label={`「${task.title}」の締切日`}
                onChange={(event) =>
                  setEditing({ ...editing, deadline: event.target.value })
                }
              />
            </label>
          </div>
        )}
        <div className="ui-actions">
          <button
            type="submit"
            className="ui-button ui-button-strong"
            disabled={!editing.title.trim()}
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
        </div>
      </form>
    )
  }

  function renderChild(child: Task) {
    const done = child.completedAt !== null
    const meta = dateSummary(child, today)
    return (
      <li
        key={child.id}
        className={done ? 'task-add-child is-completed' : 'task-add-child'}
      >
        {editing?.id === child.id ? (
          renderEditForm(child, true)
        ) : (
          <>
            <span className="task-add-child-mark" aria-hidden="true">
              {done && <Icon name="check" />}
            </span>
            <span className="task-add-child-text">
              <span className="task-add-child-title">
                {child.title}
                {done && <span className="ui-visually-hidden">（完了）</span>}
              </span>
              {meta && <span className="task-add-meta">{meta}</span>}
              {child.description && (
                <span className="task-add-child-description">
                  {child.description}
                </span>
              )}
            </span>
            <span className="task-add-child-actions">
              <button
                type="button"
                className="ui-icon-button"
                aria-label={`「${child.title}」を編集`}
                title="編集"
                onClick={() => startEdit(child)}
              >
                <Icon name="edit" />
              </button>
              <button
                type="button"
                className="ui-icon-button ui-danger"
                aria-label={`「${child.title}」を削除`}
                title="削除"
                onClick={() => void deleteTask(child)}
              >
                <Icon name="trash" />
              </button>
            </span>
          </>
        )}
      </li>
    )
  }

  function renderDetail(parent: Task, children: Task[]) {
    const activeChildAdd = childAdd?.parentId === parent.id ? childAdd : null
    const splitForParent =
      parentSplit.status === 'editing' && parentSplit.parentId === parent.id
        ? parentSplit
        : null
    const isParentSplitting =
      parentSplit.status === 'loading' && parentSplit.parentId === parent.id
    const isEditingParent = editing?.id === parent.id
    return (
      <div id={`task-add-detail-${parent.id}`} className="task-add-detail">
        {parent.description && !isEditingParent && (
          <p className="task-add-detail-description">{parent.description}</p>
        )}

        <div className="task-add-fields">
          <div className="task-add-field" role="group" aria-label="予定">
            <span className="task-add-field-label" aria-hidden="true">
              予定
            </span>
            <span className="task-add-field-control">
              {dateInput(parent, 'start', parent.scheduledStartDate, '開始日')}
              <span aria-hidden="true">〜</span>
              {dateInput(parent, 'end', parent.scheduledEndDate, '終了日')}
            </span>
          </div>
          <div className="task-add-field">
            <span className="task-add-field-label" aria-hidden="true">
              締切日
            </span>
            <span className="task-add-field-control">
              {dateInput(parent, 'deadline', parent.deadlineDate, '締切日')}
            </span>
          </div>
        </div>

        {children.length > 0 && (
          <ul
            className="task-add-children"
            aria-label={`「${parent.title}」の小タスク`}
          >
            {children.map(renderChild)}
          </ul>
        )}

        <div className="task-add-detail-actions">
          <button
            type="button"
            className="ui-text-button"
            disabled={saving || parentSplit.status !== 'idle'}
            onClick={() => void startParentSplit(parent)}
          >
            <Icon name="sparkle" />
            {isParentSplitting ? '分けています…' : '小さく分ける'}
          </button>
          {!activeChildAdd && (
            <button
              type="button"
              className="ui-text-button"
              onClick={() =>
                setChildAdd({ parentId: parent.id, title: '', description: '' })
              }
            >
              <Icon name="plus" />
              小タスクを追加
            </button>
          )}
          {!isEditingParent && (
            <button
              type="button"
              className="ui-text-button"
              onClick={() => startEdit(parent)}
            >
              <Icon name="edit" />
              名前とメモを編集
            </button>
          )}
          <button
            type="button"
            className="ui-text-button ui-danger task-add-delete"
            onClick={() => void deleteTask(parent)}
          >
            <Icon name="trash" />
            削除
          </button>
        </div>

        {activeChildAdd && (
          <form
            className="task-add-edit-form"
            onSubmit={(event) => {
              event.preventDefault()
              void addChild(parent)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setChildAdd(null)
            }}
          >
            <input
              className="ui-input"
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
              className="ui-input"
              rows={2}
              aria-label="追加する小タスクのメモ"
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
            <div className="ui-actions">
              <button
                type="submit"
                className="ui-button ui-button-strong"
                disabled={!activeChildAdd.title.trim() || saving}
              >
                追加
              </button>
              <button
                type="button"
                className="ui-text-button"
                onClick={() => setChildAdd(null)}
              >
                キャンセル
              </button>
            </div>
          </form>
        )}

        {splitForParent && (
          <SplitCandidateEditor
            drafts={splitForParent.drafts}
            failureMessage={splitForParent.failureMessage}
            busy={saving}
            allowEmpty={false}
            confirmLabel="小タスクを追加"
            onChange={(drafts) => setParentSplit({ ...splitForParent, drafts })}
            onConfirm={() => void confirmParentSplit(parent.id)}
            onCancel={() => {
              parentSplitSeqRef.current += 1
              setParentSplit({ status: 'idle' })
            }}
          />
        )}
      </div>
    )
  }

  function renderParent(parent: Task) {
    const children = childrenOf(tasks, parent.id)
    const doneChildren = children.filter(
      (child) => child.completedAt !== null,
    ).length
    const isExpanded = expandedIds.has(parent.id)
    const metaParts = [dateSummary(parent, today)]
    if (children.length > 0) {
      metaParts.push(`小タスク ${doneChildren}/${children.length}`)
    }
    const meta = metaParts.filter(Boolean).join('・')
    return (
      <li key={parent.id} className="task-add-item">
        {editing?.id === parent.id ? (
          renderEditForm(parent, false)
        ) : (
          <button
            type="button"
            className="task-add-row-toggle"
            aria-expanded={isExpanded}
            aria-controls={
              isExpanded ? `task-add-detail-${parent.id}` : undefined
            }
            onClick={() => toggleExpanded(parent.id)}
          >
            <span className="task-add-row-text">
              <span className="task-add-title">
                {priorityOf(parent) === 'highest' && (
                  <span className="task-add-star">
                    <Icon name="star" filled />
                    <span className="ui-visually-hidden">最優先</span>
                  </span>
                )}
                {parent.title}
              </span>
              {meta && <span className="task-add-meta">{meta}</span>}
              {!isExpanded && parent.description && (
                <span className="task-add-row-description">
                  {parent.description}
                </span>
              )}
            </span>
            <Icon name="chevronDown" className="ui-chevron" />
          </button>
        )}
        {isExpanded && renderDetail(parent, children)}
      </li>
    )
  }

  const parents = topLevelTasks(tasks)
  const isParentDone = (parent: Task) =>
    parent.completedAt !== null &&
    childrenOf(tasks, parent.id).every((child) => child.completedAt !== null)
  const activeParents = parents.filter((parent) => !isParentDone(parent))
  const doneParents = parents.filter(isParentDone)
  const composerLocked = split.status !== 'idle'

  return (
    <main className="page task-add-page">
      <header className="page-header">
        <h1>タスク</h1>
      </header>

      <form
        className="task-add-composer"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void addManually()
        }}
      >
        <input
          className="ui-input task-add-title-input"
          aria-label="やりたいこと・目標"
          placeholder="やりたいこと・目標（例: 英語の小テストに備える）"
          value={title}
          maxLength={TASK_TITLE_MAX_LENGTH}
          disabled={composerLocked}
          onChange={(event) => {
            setTitle(event.target.value)
            setAddedTitle(null)
          }}
        />
        <textarea
          className="ui-input task-add-description-input"
          rows={2}
          aria-label="メモ"
          placeholder="メモ（任意）: 範囲や手順など。小さく分けるときのヒントになります"
          value={description}
          maxLength={TASK_DESCRIPTION_MAX_LENGTH}
          disabled={composerLocked}
          onChange={(event) => setDescription(event.target.value)}
        />

        <div className="task-add-dates">
          <button
            type="button"
            className="ui-text-button task-add-dates-toggle"
            aria-expanded={showDates}
            aria-controls={showDates ? 'task-add-date-inputs' : undefined}
            disabled={composerLocked}
            onClick={() => setShowDates((current) => !current)}
          >
            <Icon name="calendar" />
            <span>
              {newDateSummary || '日付なし'}
              <span className="ui-visually-hidden">（日付を変更）</span>
            </span>
            <Icon name="chevronDown" className="ui-chevron" />
          </button>
          {showDates && (
            <div id="task-add-date-inputs" className="task-add-date-grid">
              <label className="task-add-date-field">
                <span>開始日</span>
                <input
                  type="date"
                  className="ui-input"
                  value={scheduledStart}
                  disabled={composerLocked}
                  onChange={(event) => handleNewStartChange(event.target.value)}
                />
              </label>
              <label className="task-add-date-field">
                <span>終了日</span>
                <input
                  type="date"
                  className="ui-input"
                  value={scheduledEnd}
                  min={scheduledStart || undefined}
                  disabled={composerLocked}
                  onChange={(event) => setScheduledEnd(event.target.value)}
                />
              </label>
              <label className="task-add-date-field">
                <span>締切日</span>
                <input
                  type="date"
                  className="ui-input"
                  value={deadline}
                  disabled={composerLocked}
                  onChange={(event) => setDeadline(event.target.value)}
                />
              </label>
            </div>
          )}
        </div>

        <div className="task-add-submit">
          <p className="task-add-privacy">
            タスク名とメモは、小さく分けるときや褒め言葉を作るときにAIへ送られます。個人情報は入力しないでください。
          </p>
          <div className="task-add-submit-buttons">
            <button
              type="button"
              className="ui-button"
              disabled={!canSubmit || composerLocked}
              onClick={() => void startSplit()}
            >
              <Icon name="sparkle" />
              {split.status === 'loading' ? '分けています…' : '小さく分ける'}
            </button>
            <button
              type="submit"
              className="ui-button ui-button-strong"
              disabled={!canSubmit || composerLocked}
            >
              追加
            </button>
          </div>
        </div>
        <p className="task-add-status" role="status">
          {addedTitle && (
            <>
              <Icon name="check" />「{addedTitle}」を追加しました
            </>
          )}
        </p>
        {formError && (
          <p className="ui-error" role="alert">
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
              split.drafts.length > 0 ? '小タスクごと追加' : 'このまま追加'
            }
            onChange={(drafts) => setSplit({ ...split, drafts })}
            onConfirm={() => void confirmSplit(split.drafts)}
            onCancel={() => setSplit({ status: 'idle' })}
          />
        </div>
      )}

      <section className="ui-section" aria-labelledby="task-add-list-heading">
        <h2 id="task-add-list-heading" className="ui-section-title">
          登録したタスク
        </h2>
        {listError && (
          <p className="ui-error" role="alert">
            {listError}
          </p>
        )}
        {status === 'loading' ? (
          <p className="ui-empty">読み込み中…</p>
        ) : status === 'error' ? (
          <p className="ui-error" role="alert">
            {errorMessage}
          </p>
        ) : parents.length === 0 ? (
          <p className="ui-empty">まだタスクはありません。</p>
        ) : (
          <>
            {activeParents.length > 0 ? (
              <ul className="task-add-list">
                {activeParents.map(renderParent)}
              </ul>
            ) : (
              <p className="ui-empty">すべて完了しています。</p>
            )}
            {doneParents.length > 0 && (
              <details className="task-add-done">
                <summary>
                  完了したタスク
                  <span className="task-add-done-count">
                    {doneParents.length}
                  </span>
                  <Icon name="chevronDown" className="ui-chevron" />
                </summary>
                <ul className="task-add-list">
                  {doneParents.map(renderParent)}
                </ul>
              </details>
            )}
          </>
        )}
      </section>
    </main>
  )
}
