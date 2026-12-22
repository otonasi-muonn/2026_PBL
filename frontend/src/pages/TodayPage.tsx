import { useEffect, useRef, useState } from 'react'
import Icon from '../components/Icon'
import PraiseModal from '../components/PraiseModal'
import SplitCandidateEditor from '../components/SplitCandidateEditor'
import { useAppData } from '../hooks/useAppData'
import { useToday } from '../hooks/useToday'
import { requestTaskSplit } from '../lib/api'
import { DataOperationError, toUserMessage } from '../lib/dataErrors'
import {
  formatMonthDayLong,
  formatRelativeDay,
  isLocalDate,
  todayLocalDate,
} from '../lib/dateUtils'
import { runExclusive } from '../lib/exclusive'
import { ratePraiseRecord } from '../lib/praiseRepository'
import { PRAISE_RATING_OPTIONS } from '../lib/praiseRatings'
import { generatePraiseForCompletedTask } from '../lib/praiseService'
import type { CandidateDraft } from '../lib/splitCandidates'
import {
  draftsFromSplit,
  draftsToTaskInputs,
  splitFailureMessage,
} from '../lib/splitCandidates'
import { isSpeechSupported, speakText, stopSpeech } from '../lib/speech'
import { scheduleUpdate } from '../lib/taskEdit'
import {
  addChildTasks,
  completeTask,
  getTask,
  listTasks,
  reopenTask,
  setTaskPriority,
  softDeleteTask,
  TASK_DESCRIPTION_MAX_LENGTH,
  TASK_TITLE_MAX_LENGTH,
  updateTask,
} from '../lib/taskRepository'
import { compareActiveTasks, priorityOf } from '../lib/taskSelectors'
import type { TodayRow } from '../lib/todayRules'
import {
  isProgressPraiseMilestone,
  isTodayRowCompleted,
  selectTodayRows,
  summarizeTodayProgress,
  todayProgressTasks,
} from '../lib/todayRules'
import type { PraiseRating, PraiseRecord } from '../types/praise'
import type { Page } from '../types'
import type { LocalDate, Task, TaskPriority } from '../types/task'
import './TodayPage.css'

// 今日のタスク画面。子タスクの達成も全体の進捗率・褒め言葉の節目に反映する。

type RowSplitState =
  | { status: 'idle' }
  | { status: 'loading' }
  | {
      status: 'editing'
      drafts: CandidateDraft[]
      failureMessage: string | null
    }

type DateField = 'start' | 'end' | 'deadline'

type InlineEditDraft = {
  id: string
  title: string
  description: string
}

/** 優先度の選択肢（詳細の中の切り替え、左から最優先・通常・最低） */
const PRIORITY_OPTIONS: { value: TaskPriority; label: string }[] = [
  { value: 'highest', label: '最優先' },
  { value: 'normal', label: '通常' },
  { value: 'lowest', label: '後回し' },
]

/** 完了・再開の保存を順番に行うためのロックの名前（別のタブとも共有する） */
const TODAY_TOGGLE_LOCK = 'pbl-todo-today-toggle'

type TaskRowProps = {
  row: TodayRow
  today: LocalDate
  editingDraft: InlineEditDraft | null
  /** completed: チェックボックスで選んだ状態（true で完了、false で未完了に戻す） */
  onToggle: (task: Task, completed: boolean) => void
  onEditStart: (task: Task) => void
  onEditChange: (
    patch: Partial<Pick<InlineEditDraft, 'title' | 'description'>>,
  ) => void
  onEditSave: () => void
  onEditCancel: () => void
  onDelete: (task: Task) => void
  onPriority: (task: Task, priority: TaskPriority) => void
  /** 行の中の操作（日付・小タスク・分割）の失敗を画面に表示する（null で表示を消す） */
  onError: (message: string | null) => void
}

function TaskRow({
  row,
  today,
  editingDraft,
  onToggle,
  onEditStart,
  onEditChange,
  onEditSave,
  onEditCancel,
  onDelete,
  onPriority,
  onError,
}: TaskRowProps) {
  const { task, parent, children } = row
  const isParentRow = task.parentId === null
  const isEditing = editingDraft !== null
  const completed = isTodayRowCompleted(row)
  const priority = priorityOf(task)
  const [expanded, setExpanded] = useState(false)
  // 小タスクのインライン編集（名前・詳細説明）
  const [subtaskEdit, setSubtaskEdit] = useState<InlineEditDraft | null>(null)
  // 「手動で追加」の入力欄
  const [subtaskAdd, setSubtaskAdd] = useState<{
    title: string
    description: string
  } | null>(null)
  const [savingSubtask, setSavingSubtask] = useState(false)
  const [split, setSplit] = useState<RowSplitState>({ status: 'idle' })
  const [savingSplit, setSavingSplit] = useState(false)

  // 日付は入力の途中では反映せず、フォーカスが外れるか Enter を押した時点で反映する
  const [dateDrafts, setDateDrafts] = useState<
    Partial<Record<DateField, string>>
  >({})

  const runAndReport = async (action: () => Promise<unknown>) => {
    onError(null)
    try {
      await action()
    } catch (error) {
      onError(toUserMessage(error))
    }
  }

  const commitDate = (field: DateField) => {
    const draft = dateDrafts[field]
    if (draft === undefined) return
    setDateDrafts((current) => ({ ...current, [field]: undefined }))
    if (draft !== '' && !isLocalDate(draft)) return
    const date = draft === '' ? null : draft
    if (field === 'deadline') {
      if (date === task.deadlineDate) return
      void runAndReport(() => updateTask(task.id, { deadlineDate: date }))
      return
    }
    const update = scheduleUpdate(task, field, date)
    if (
      update.scheduledStartDate === task.scheduledStartDate &&
      update.scheduledEndDate === task.scheduledEndDate
    ) {
      return
    }
    void runAndReport(() => updateTask(task.id, update))
  }

  const dateInput = (field: DateField, value: string | null, label: string) => (
    <input
      type="date"
      className="ui-input today-date-input"
      value={dateDrafts[field] ?? value ?? ''}
      aria-label={`「${task.title}」の${label}`}
      onChange={(event) =>
        setDateDrafts((current) => ({
          ...current,
          [field]: event.target.value,
        }))
      }
      onBlur={() => commitDate(field)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
    />
  )

  const submitSubtaskAdd = async () => {
    const draft = subtaskAdd
    if (draft === null || draft.title.trim() === '' || savingSubtask) return
    setSavingSubtask(true)
    await runAndReport(async () => {
      await addChildTasks(task.id, [
        {
          title: draft.title,
          description: draft.description,
          origin: 'manual',
        },
      ])
      setSubtaskAdd((current) => (current === draft ? null : current))
    })
    setSavingSubtask(false)
  }

  const startSubtaskEdit = (subtask: Task) => {
    setSubtaskEdit({
      id: subtask.id,
      title: subtask.title,
      description: subtask.description,
    })
  }

  const saveSubtaskEdit = () => {
    const draft = subtaskEdit
    if (draft === null || draft.title.trim() === '') return
    const target = children.find((child) => child.id === draft.id)
    if (
      target &&
      draft.title.trim() === target.title &&
      draft.description.trim() === target.description
    ) {
      setSubtaskEdit(null)
      return
    }
    void runAndReport(async () => {
      await updateTask(draft.id, {
        title: draft.title,
        description: draft.description,
      })
      setSubtaskEdit((current) => (current === draft ? null : current))
    })
  }

  const splitSeqRef = useRef(0)
  useEffect(() => {
    return () => {
      splitSeqRef.current += 1
    }
  }, [])

  const startSplit = async () => {
    const seq = ++splitSeqRef.current
    setExpanded(true)
    setSplit({ status: 'loading' })
    const result = await requestTaskSplit({
      title: task.title,
      description: task.description,
    })
    if (splitSeqRef.current !== seq) return
    const latest = await getTask(task.id)
    if (splitSeqRef.current !== seq) return
    if (!latest || latest.deletedAt !== null) {
      setSplit({ status: 'idle' })
      return
    }
    setSplit((current) => {
      if (current.status !== 'loading') return current
      return result.ok
        ? {
            status: 'editing',
            drafts: draftsFromSplit(result.subtasks),
            failureMessage: null,
          }
        : {
            status: 'editing',
            drafts: [],
            failureMessage: splitFailureMessage(result.reason, false),
          }
    })
  }

  const confirmSplit = async (drafts: CandidateDraft[]) => {
    setSavingSplit(true)
    onError(null)
    try {
      await addChildTasks(task.id, draftsToTaskInputs(drafts))
      splitSeqRef.current += 1
      setSplit({ status: 'idle' })
    } catch (error) {
      onError(toUserMessage(error))
    } finally {
      setSavingSplit(false)
    }
  }

  // 完了した小タスクは下に下げ、未完了の中では優先度順・締切が近い順にする
  const displaySubtasks = [...children].sort(compareActiveTasks)
  const completedSubtaskCount = children.filter(
    (child) => child.completedAt !== null,
  ).length
  const detailId = `today-detail-${task.id}`
  const metaParts: string[] = []
  if (task.deadlineDate) {
    metaParts.push(`締切 ${formatRelativeDay(task.deadlineDate, today)}`)
  }
  if (priority === 'lowest') metaParts.push('後回し')

  const toggleExpanded = () => {
    setExpanded((prev) => {
      if (prev) setSubtaskEdit(null)
      return !prev
    })
  }

  return (
    <li className={completed ? 'today-row is-completed' : 'today-row'}>
      <div className="today-row-main">
        <label className="today-check-hit">
          <input
            type="checkbox"
            className="today-checkbox"
            checked={completed}
            onChange={(event) => onToggle(task, event.currentTarget.checked)}
            aria-label={`「${task.title}」を完了にする`}
          />
        </label>
        {isEditing && editingDraft ? (
          <form
            className="today-edit-form"
            onSubmit={(event) => {
              event.preventDefault()
              onEditSave()
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') onEditCancel()
            }}
          >
            <input
              className="ui-input"
              aria-label="タスク名"
              value={editingDraft.title}
              maxLength={TASK_TITLE_MAX_LENGTH}
              onChange={(event) => onEditChange({ title: event.target.value })}
              autoFocus
            />
            <textarea
              className="ui-input"
              rows={2}
              aria-label="メモ"
              placeholder="メモ（任意）"
              value={editingDraft.description}
              maxLength={TASK_DESCRIPTION_MAX_LENGTH}
              onChange={(event) =>
                onEditChange({ description: event.target.value })
              }
            />
            <div className="ui-actions">
              <button
                type="submit"
                className="ui-button ui-button-strong"
                disabled={!editingDraft.title.trim()}
              >
                保存
              </button>
              <button
                type="button"
                className="ui-text-button"
                onClick={onEditCancel}
              >
                キャンセル
              </button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            className="today-row-toggle"
            aria-expanded={expanded}
            aria-controls={expanded ? detailId : undefined}
            onClick={toggleExpanded}
          >
            <span className="today-row-text">
              {parent && (
                <span className="today-row-parent">{parent.title}</span>
              )}
              <span className="today-title">
                {priority === 'highest' && (
                  <span className="today-star">
                    <Icon name="star" filled />
                    <span className="ui-visually-hidden">最優先</span>
                  </span>
                )}
                {task.title}
              </span>
              {metaParts.length > 0 && (
                <span className="today-row-meta">{metaParts.join('・')}</span>
              )}
              {!expanded && task.description && (
                <span className="today-row-description">
                  {task.description}
                </span>
              )}
            </span>
            {children.length > 0 && (
              <span className="today-row-count">
                <span aria-hidden="true">
                  {completedSubtaskCount}/{children.length}
                </span>
                <span className="ui-visually-hidden">
                  小タスク{children.length}件中{completedSubtaskCount}件完了
                </span>
              </span>
            )}
            <Icon name="chevronDown" className="ui-chevron" />
          </button>
        )}
      </div>

      {displaySubtasks.length > 0 && (
        <ul
          className="today-subtasks"
          aria-label={`「${task.title}」の小タスク`}
        >
          {displaySubtasks.map((subtask) => {
            const subDone = subtask.completedAt !== null
            return (
              <li
                key={subtask.id}
                className={
                  subDone ? 'today-subtask is-completed' : 'today-subtask'
                }
              >
                <label className="today-check-hit today-check-hit-sm">
                  <input
                    type="checkbox"
                    className="today-checkbox"
                    checked={subDone}
                    onChange={(event) =>
                      onToggle(subtask, event.currentTarget.checked)
                    }
                    aria-label={`「${subtask.title}」を完了にする`}
                  />
                </label>

                {subtaskEdit?.id === subtask.id ? (
                  <form
                    className="today-edit-form"
                    onSubmit={(e) => {
                      e.preventDefault()
                      saveSubtaskEdit()
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setSubtaskEdit(null)
                    }}
                  >
                    <input
                      className="ui-input"
                      value={subtaskEdit.title}
                      maxLength={TASK_TITLE_MAX_LENGTH}
                      onChange={(e) =>
                        setSubtaskEdit({
                          ...subtaskEdit,
                          title: e.target.value,
                        })
                      }
                      aria-label="小タスク名"
                      autoFocus
                    />
                    <textarea
                      className="ui-input"
                      rows={2}
                      value={subtaskEdit.description}
                      maxLength={TASK_DESCRIPTION_MAX_LENGTH}
                      onChange={(e) =>
                        setSubtaskEdit({
                          ...subtaskEdit,
                          description: e.target.value,
                        })
                      }
                      placeholder="手順やメモ（任意）"
                      aria-label="小タスクのメモ"
                    />
                    <div className="ui-actions">
                      <button
                        type="submit"
                        className="ui-button ui-button-strong"
                        disabled={subtaskEdit.title.trim() === ''}
                      >
                        保存
                      </button>
                      <button
                        type="button"
                        className="ui-text-button"
                        onClick={() => setSubtaskEdit(null)}
                      >
                        キャンセル
                      </button>
                    </div>
                  </form>
                ) : (
                  <>
                    <div className="today-subtask-body">
                      <span className="today-subtask-title">
                        {subtask.title}
                      </span>
                      {subtask.description && (
                        <span className="today-subtask-description">
                          {subtask.description}
                        </span>
                      )}
                    </div>
                    {expanded && (
                      <div className="today-subtask-actions">
                        <button
                          type="button"
                          className="ui-icon-button"
                          aria-label={`「${subtask.title}」を編集`}
                          title="編集"
                          onClick={() => startSubtaskEdit(subtask)}
                        >
                          <Icon name="edit" />
                        </button>
                        <button
                          type="button"
                          className="ui-icon-button ui-danger"
                          aria-label={`「${subtask.title}」を削除`}
                          title="削除"
                          onClick={() =>
                            void runAndReport(() => softDeleteTask(subtask.id))
                          }
                        >
                          <Icon name="trash" />
                        </button>
                      </div>
                    )}
                  </>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {expanded && (
        <div id={detailId} className="today-detail">
          {task.description && !isEditing && (
            <p className="today-detail-description">{task.description}</p>
          )}

          <div className="today-fields">
            <div className="today-field" role="group" aria-label="予定">
              <span className="today-field-label" aria-hidden="true">
                予定
              </span>
              <span className="today-field-control">
                {dateInput('start', task.scheduledStartDate, '開始日')}
                <span aria-hidden="true">〜</span>
                {dateInput('end', task.scheduledEndDate, '終了日')}
              </span>
            </div>
            <div className="today-field">
              <span className="today-field-label" aria-hidden="true">
                締切
              </span>
              <span className="today-field-control">
                {dateInput('deadline', task.deadlineDate, '締切')}
              </span>
            </div>
            <div className="today-field">
              <span className="today-field-label" aria-hidden="true">
                優先度
              </span>
              <span
                className="ui-segmented"
                role="group"
                aria-label={`「${task.title}」の優先度`}
              >
                {PRIORITY_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={priority === option.value}
                    onClick={() => onPriority(task, option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </span>
            </div>
          </div>

          <div className="today-detail-actions">
            {isParentRow && (
              <>
                <button
                  type="button"
                  className="ui-text-button"
                  disabled={split.status !== 'idle'}
                  onClick={() => void startSplit()}
                >
                  <Icon name="sparkle" />
                  {split.status === 'loading'
                    ? '分けています…'
                    : 'AIで小さく分ける'}
                </button>
                <button
                  type="button"
                  className="ui-text-button"
                  onClick={() =>
                    setSubtaskAdd(
                      (current) => current ?? { title: '', description: '' },
                    )
                  }
                >
                  <Icon name="plus" />
                  小タスクを追加
                </button>
              </>
            )}
            {!isEditing && (
              <button
                type="button"
                className="ui-text-button"
                onClick={() => onEditStart(task)}
              >
                <Icon name="edit" />
                名前とメモを編集
              </button>
            )}
            <button
              type="button"
              className="ui-text-button ui-danger today-delete"
              onClick={() => {
                splitSeqRef.current += 1
                setSplit({ status: 'idle' })
                onDelete(task)
              }}
            >
              <Icon name="trash" />
              削除
            </button>
          </div>

          {subtaskAdd !== null && (
            <form
              className="today-edit-form today-add-form"
              onSubmit={(e) => {
                e.preventDefault()
                void submitSubtaskAdd()
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setSubtaskAdd(null)
              }}
            >
              <input
                className="ui-input"
                value={subtaskAdd.title}
                maxLength={TASK_TITLE_MAX_LENGTH}
                onChange={(e) =>
                  setSubtaskAdd({ ...subtaskAdd, title: e.target.value })
                }
                placeholder="小タスクを入力"
                aria-label="追加する小タスク"
                autoFocus
              />
              <textarea
                className="ui-input"
                rows={2}
                value={subtaskAdd.description}
                maxLength={TASK_DESCRIPTION_MAX_LENGTH}
                onChange={(e) =>
                  setSubtaskAdd({ ...subtaskAdd, description: e.target.value })
                }
                placeholder="手順やメモ（任意）"
                aria-label="追加する小タスクのメモ"
              />
              <div className="ui-actions">
                <button
                  type="submit"
                  className="ui-button ui-button-strong"
                  disabled={savingSubtask || subtaskAdd.title.trim() === ''}
                >
                  追加
                </button>
                <button
                  type="button"
                  className="ui-text-button"
                  onClick={() => setSubtaskAdd(null)}
                >
                  キャンセル
                </button>
              </div>
            </form>
          )}

          {split.status === 'editing' && (
            <SplitCandidateEditor
              drafts={split.drafts}
              failureMessage={split.failureMessage}
              busy={savingSplit}
              allowEmpty={false}
              confirmLabel="小タスクを追加"
              onChange={(drafts) => setSplit({ ...split, drafts })}
              onConfirm={() => void confirmSplit(split.drafts)}
              onCancel={() => {
                splitSeqRef.current += 1
                setSplit({ status: 'idle' })
              }}
            />
          )}
        </div>
      )}
    </li>
  )
}

type TodayPageProps = {
  onNavigate: (page: Page) => void
}

export default function TodayPage({ onNavigate }: TodayPageProps) {
  const { status, tasks, praiseRecords, errorMessage } = useAppData()
  const todayKey = useToday()
  // 表示を待っている褒め言葉。先頭を表示し、評価を選ぶ（または Esc/背景クリック）と次へ進む
  const [praiseQueue, setPraiseQueue] = useState<PraiseRecord[]>([])
  const [editing, setEditing] = useState<InlineEditDraft | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  // 進捗100%で出すアンケート案内ポップを閉じたときの状態（日付と件数）。
  // 件数が変わって再び100%になったら、また出す
  const [surveyPopupDismissedAt, setSurveyPopupDismissedAt] = useState<
    string | null
  >(null)

  const rows = selectTodayRows(tasks, todayKey)
  // 未完了が上 → 優先度（最優先・通常・最低）→ 締切が近い順 → 元の順序
  const displayRows = [...rows].sort(
    (a, b) =>
      Number(isTodayRowCompleted(a)) - Number(isTodayRowCompleted(b)) ||
      compareActiveTasks(a.task, b.task),
  )
  // 親タスク単位で均等配分し、小タスクがある親は小タスク間で均等分配した進捗率を計算する
  const {
    percent: progress,
    completedUnits,
    totalUnits,
    completedSubtasks,
    totalSubtasks,
  } = summarizeTodayProgress(rows)

  const praise = praiseQueue[0] ?? null
  const shownPraise = praise
    ? (praiseRecords.find((record) => record.id === praise.id) ?? praise)
    : null

  /** 読み上げを止める処理 */
  useEffect(() => {
    return () => {
      stopSpeech()
    }
  }, [shownPraise?.id])

  /**
   * 完了（completed が true）または再開を保存する。
   * 褒め言葉を出す節目を越えたときは確定した completedAt を返し、それ以外は null を返す。
   */
  const saveToggle = async (
    task: Task,
    completed: boolean,
  ): Promise<string | null> => {
    if (!completed) {
      await reopenTask(task.id)
      return null
    }
    const todayDate = todayLocalDate()
    const beforeSummary = summarizeTodayProgress(
      selectTodayRows(await listTasks(), todayDate),
    )
    const result = await completeTask(task.id)
    if (!result.changed || result.task.completedAt === null) return null
    const afterRows = selectTodayRows(await listTasks(), todayDate)
    if (!todayProgressTasks(afterRows).some((item) => item.id === task.id)) {
      return null
    }
    const afterSummary = summarizeTodayProgress(afterRows)
    return isProgressPraiseMilestone(beforeSummary, afterSummary)
      ? result.task.completedAt
      : null
  }

  /** 褒め言葉を生成（API が使えなければ固定リスト）して保存し、表示の待ち行列に加える */
  const showPraise = async (task: Task, expectedCompletedAt: string) => {
    try {
      const parentTitle =
        task.parentId === null
          ? null
          : ((await getTask(task.parentId))?.title ?? null)
      const record = await generatePraiseForCompletedTask({
        taskId: task.id,
        expectedCompletedAt,
        parentTitle,
      })
      if (record) {
        // 表示中（先頭）のモーダルは後から届いた別メッセージで差し替えず、未表示の古い待ち行列のみ整理する
        setPraiseQueue((queue) => [
          ...queue.filter(
            (item, index) =>
              item.id !== record.id &&
              (index === 0 || item.taskId !== record.taskId),
          ),
          record,
        ])
      }
    } catch (error) {
      setActionError(toUserMessage(error))
    }
  }

  const handleToggle = (task: Task, completed: boolean) => {
    void runExclusive(TODAY_TOGGLE_LOCK, async () => {
      setActionError(null)
      try {
        const completedAt = await saveToggle(task, completed)
        if (completedAt !== null) void showPraise(task, completedAt)
      } catch (error) {
        setActionError(toUserMessage(error))
      }
    })
  }

  const startEdit = (task: Task) => {
    setEditing({
      id: task.id,
      title: task.title,
      description: task.description,
    })
  }

  const saveEdit = async () => {
    const draft = editing
    if (draft === null || !draft.title.trim()) return
    const target = tasks.find((item) => item.id === draft.id)
    if (
      target &&
      draft.title.trim() === target.title &&
      draft.description.trim() === target.description
    ) {
      setEditing(null)
      return
    }
    setActionError(null)
    try {
      await updateTask(draft.id, {
        title: draft.title,
        description: draft.description,
      })
      setEditing((current) => (current === draft ? null : current))
    } catch (error) {
      setActionError(toUserMessage(error))
    }
  }

  const handlePriority = async (task: Task, priority: TaskPriority) => {
    if (priorityOf(task) === priority) return
    setActionError(null)
    try {
      await setTaskPriority(task.id, priority)
    } catch (error) {
      setActionError(toUserMessage(error))
    }
  }

  const handleDelete = async (task: Task) => {
    setActionError(null)
    try {
      await softDeleteTask(task.id)
      setEditing((current) => (current?.id === task.id ? null : current))
    } catch (error) {
      setActionError(toUserMessage(error))
    }
  }

  // Issue #60: フィードバックを選んだら保存してそのままモーダルを閉じる
  const rateAndClosePraise = async (rating: PraiseRating) => {
    if (!shownPraise) return
    const targetId = shownPraise.id
    setActionError(null)
    setPraiseQueue((queue) =>
      queue[0]?.id === targetId ? queue.slice(1) : queue,
    )
    try {
      await ratePraiseRecord(targetId, rating)
    } catch (error) {
      // 再生成や削除ですでに置き換えられた古いメッセージ ID への評価は無視して誤登録を防ぐ
      if (error instanceof DataOperationError && error.code === 'not_found') {
        return
      }
      setActionError(toUserMessage(error))
    }
  }

  const allDone = totalUnits > 0 && progress === 100
  const surveyPopupKey = `${todayKey}:${completedUnits}/${totalUnits}`
  const showSurveyPopup = allDone && surveyPopupDismissedAt !== surveyPopupKey
  const progressText =
    totalSubtasks > 0
      ? `${totalUnits}件中${completedUnits}件完了（小タスク${totalSubtasks}件中${completedSubtasks}件）`
      : `${totalUnits}件中${completedUnits}件完了`

  return (
    <main className="page today-page">
      <header className="page-header">
        <h1>今日のタスク</h1>
        <span className="page-header-meta">{formatMonthDayLong(todayKey)}</span>
      </header>

      {totalUnits > 0 && (
        <div className={allDone ? 'today-progress is-done' : 'today-progress'}>
          <div
            className="today-progress-track"
            role="progressbar"
            aria-valuenow={progress}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuetext={`${progress}%（${progressText}）`}
            aria-label="今日の積み重ね"
          >
            <div
              className="today-progress-fill"
              style={{ width: `${progress}%` }}
            />
          </div>
          <p className="today-progress-text" aria-hidden="true">
            {allDone ? (
              '今日の分はすべて完了'
            ) : (
              <>
                <strong>{completedUnits}</strong> / {totalUnits} 完了
              </>
            )}
          </p>
        </div>
      )}

      {actionError && (
        <p className="ui-error" role="alert">
          {actionError}
        </p>
      )}

      {status === 'loading' ? (
        <p className="ui-empty">読み込み中…</p>
      ) : status === 'error' ? (
        <p className="ui-error" role="alert">
          {errorMessage}
        </p>
      ) : rows.length === 0 ? (
        <div className="today-empty">
          <p>今日やることを追加すると、ここに並びます。</p>
          <button
            type="button"
            className="ui-button ui-button-strong"
            onClick={() => onNavigate('add')}
          >
            <Icon name="plus" />
            タスクを追加
          </button>
        </div>
      ) : (
        <ul className="today-list">
          {displayRows.map((row) => (
            <TaskRow
              key={row.task.id}
              row={row}
              today={todayKey}
              editingDraft={editing?.id === row.task.id ? editing : null}
              onToggle={handleToggle}
              onEditStart={startEdit}
              onEditChange={(patch) =>
                setEditing((current) => current && { ...current, ...patch })
              }
              onEditSave={() => void saveEdit()}
              onEditCancel={() => setEditing(null)}
              onDelete={(task) => void handleDelete(task)}
              onPriority={(task, priority) =>
                void handlePriority(task, priority)
              }
              onError={setActionError}
            />
          ))}
        </ul>
      )}

      <PraiseModal
        open={shownPraise !== null}
        onClose={() => setPraiseQueue((queue) => queue.slice(1))}
      >
        <p className="today-praise-message">{shownPraise?.message}</p>
        {shownPraise && isSpeechSupported() && (
          <div className="today-praise-speech">
            <button
              type="button"
              className="ui-text-button"
              onClick={() => speakText(shownPraise.message)}
            >
              褒め言葉を読み上げる
            </button>
          </div>
        )}
        <p id="today-praise-rating-prompt" className="today-praise-prompt">
          この褒め言葉はどうでしたか？
        </p>
        <div
          className="today-praise-rating"
          role="group"
          aria-labelledby="today-praise-rating-prompt"
        >
          {PRAISE_RATING_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className="ui-button today-praise-rating-button"
              onClick={() => void rateAndClosePraise(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <p className="today-praise-caption">
          あなた自身ではなく、褒め言葉への評価です。マイページでいつでも変えられます。
        </p>
      </PraiseModal>
      {showSurveyPopup && (
        <div className="today-survey-popup" role="status">
          <svg
            className="today-survey-popup-cloud"
            viewBox="-8 -6 811 595"
            aria-hidden="true"
          >
            <path
              className="today-survey-popup-cloud-shape"
              d="M 94 189 A 108 108 0 0 1 277 80 A 136 136 0 0 1 520 80 A 120 120 0 0 1 722 189 A 119 119 0 0 1 704 413 A 126 126 0 0 1 522 538 A 185 185 0 0 1 282 536 A 126 126 0 0 1 99 413 A 114 114 0 0 1 94 189 Z"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          <div className="today-survey-popup-content">
            <p className="today-survey-popup-title">
              アンケート回答を
              <br />
              お願いします
            </p>
            <p className="today-survey-popup-sub">1分で終わる簡単な質問です</p>
            <div className="today-survey-popup-actions">
              <button
                type="button"
                className="today-survey-popup-answer"
                onClick={() => onNavigate('rses')}
              >
                回答する
              </button>
              <button
                type="button"
                className="today-survey-popup-later"
                onClick={() => setSurveyPopupDismissedAt(surveyPopupKey)}
              >
                あとで
              </button>
            </div>
          </div>
          <button
            type="button"
            className="today-survey-popup-close"
            aria-label="アンケート案内を閉じる"
            onClick={() => setSurveyPopupDismissedAt(surveyPopupKey)}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <path
                d="M6 6l12 12M18 6L6 18"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
      )}
    </main>
  )
}
