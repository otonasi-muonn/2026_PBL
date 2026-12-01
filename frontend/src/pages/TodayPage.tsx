import { useEffect, useRef, useState } from 'react'
import PraiseModal from '../components/PraiseModal'
import SplitCandidateEditor from '../components/SplitCandidateEditor'
import { useAppData } from '../hooks/useAppData'
import { requestTaskSplit } from '../lib/api'
import { toUserMessage } from '../lib/dataErrors'
import { isLocalDate, todayLocalDate } from '../lib/dateUtils'
import { ratePraiseRecord } from '../lib/praiseRepository'
import {
  PRAISE_RATING_CAPTION,
  PRAISE_RATING_OPTIONS,
} from '../lib/praiseRatings'
import { generatePraiseForCompletedTask } from '../lib/praiseService'
import type { CandidateDraft } from '../lib/splitCandidates'
import {
  draftsFromSplit,
  draftsToTaskInputs,
  splitFailureMessage,
} from '../lib/splitCandidates'
import {
  addChildTasks,
  completeTask,
  reopenTask,
  softDeleteTask,
  TASK_TITLE_MAX_LENGTH,
  updateTask,
} from '../lib/taskRepository'
import type { TaskUpdate } from '../lib/taskRepository'
import type { TodayRow } from '../lib/todayRules'
import { isPraiseMilestone, selectTodayRows } from '../lib/todayRules'
import type { PraiseRating, PraiseRecord } from '../types/praise'
import type { LocalDate, Task } from '../types/task'
import './TodayPage.css'

// 今日のタスク画面。写真のモック通りの行レイアウト（☑ ▼ タイトル …）を、
// 共通部品（.ui-box / .ui-pill）と配色（--ui-*）で実装する。
// データは IndexedDB（lib/ のリポジトリ）に保存し、他の画面と共有する。
// どのタスクを今日の行に並べるかは lib/todayRules.ts の selectTodayRows() で決める。

type RowSplitState =
  | { status: 'idle' }
  | { status: 'loading' }
  | {
      status: 'editing'
      drafts: CandidateDraft[]
      failureMessage: string | null
    }

type DateField = 'start' | 'end' | 'deadline'

/** 予定の開始日・終了日を 1 つ変えたときの更新内容（開始日と終了日の前後が逆にならないようにそろえる） */
function scheduleUpdate(
  task: Task,
  field: 'start' | 'end',
  date: LocalDate | null,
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

type TaskRowProps = {
  row: TodayRow
  isEditing: boolean
  editingTitle: string
  onToggle: (task: Task) => void
  onEditStart: (task: Task) => void
  onEditChange: (title: string) => void
  onEditSave: () => void
  onEditCancel: () => void
  onDelete: (task: Task) => void
  /** 行の中の操作（日付・小タスク・分割）の失敗を画面に表示する */
  onError: (message: string) => void
}

function TaskRow({
  row,
  isEditing,
  editingTitle,
  onToggle,
  onEditStart,
  onEditChange,
  onEditSave,
  onEditCancel,
  onDelete,
  onError,
}: TaskRowProps) {
  const { task, parent, children } = row
  const isParentRow = task.parentId === null
  const completed = task.completedAt !== null
  const [expanded, setExpanded] = useState(false)
  // 小タスクのインライン編集は行の中で完結させる
  const [editingSubtaskId, setEditingSubtaskId] = useState<string | null>(null)
  const [editingSubtaskTitle, setEditingSubtaskTitle] = useState('')
  // 「手動で追加」の入力欄も行の中で完結させる
  const [isAddingSubtask, setIsAddingSubtask] = useState(false)
  const [newSubtaskTitle, setNewSubtaskTitle] = useState('')
  const [split, setSplit] = useState<RowSplitState>({ status: 'idle' })
  const [savingSplit, setSavingSplit] = useState(false)

  // 日付は入力の途中では反映しない。日付の入力欄は、年の途中で打っただけでも
  // 途中経過の値を返してくる（例: 2026 の「2」→ 0002-11-24）ため、そのまま
  // 反映するとタスクが今日の一覧から消えてしまう。フォーカスが外れるか
  // Enter を押した時点で、完全な日付（または空欄）になっている場合だけ反映する。
  const [dateDrafts, setDateDrafts] = useState<
    Partial<Record<DateField, string>>
  >({})

  const runAndReport = async (action: () => Promise<unknown>) => {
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
      className="ui-input today-deadline-input"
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
        // Enter ではフォーカスを外し、onBlur で反映する（二重に保存しないため）
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
    />
  )

  const submitSubtaskAdd = () => {
    const title = newSubtaskTitle.trim()
    if (title === '') return
    void runAndReport(async () => {
      await addChildTasks(task.id, [{ title, origin: 'manual' }])
      setNewSubtaskTitle('')
      setIsAddingSubtask(false)
    })
  }

  const startSubtaskEdit = (subtask: Task) => {
    setEditingSubtaskId(subtask.id)
    setEditingSubtaskTitle(subtask.title)
  }

  const saveSubtaskEdit = () => {
    const title = editingSubtaskTitle.trim()
    if (editingSubtaskId === null || title === '') return
    const id = editingSubtaskId
    void runAndReport(async () => {
      await updateTask(id, { title })
      setEditingSubtaskId(null)
    })
  }

  const toggleSubtask = (subtask: Task) => {
    // 小タスクの完了は、親タスクの完了とは独立している
    void runAndReport(() =>
      subtask.completedAt === null
        ? completeTask(subtask.id)
        : reopenTask(subtask.id),
    )
  }

  // AI分割: 結果を候補として ▼ の詳細に出し、確定したものだけを小タスクとして追加する
  // （既存の小タスクは、完了済みを含めて変更・削除しない）
  const startSplit = async () => {
    setExpanded(true)
    setSplit({ status: 'loading' })
    const result = await requestTaskSplit({
      title: task.title,
      description: task.description,
    })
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
            failureMessage: splitFailureMessage(result.reason, false),
          },
    )
  }

  const confirmSplit = async (drafts: CandidateDraft[]) => {
    setSavingSplit(true)
    try {
      await addChildTasks(task.id, draftsToTaskInputs(drafts))
      setSplit({ status: 'idle' })
    } catch (error) {
      onError(toUserMessage(error))
    } finally {
      setSavingSplit(false)
    }
  }

  // 親タスクの一覧と同じく、完了した小タスクは下に下げる
  const displaySubtasks = [...children].sort(
    (a, b) => Number(a.completedAt !== null) - Number(b.completedAt !== null),
  )

  // 分割・追加で小タスクが増えたら、結果が見えるよう自動で詳細を開く
  const subtaskCount = children.length
  const prevSubtaskCount = useRef(subtaskCount)
  useEffect(() => {
    if (subtaskCount > prevSubtaskCount.current) setExpanded(true)
    prevSubtaskCount.current = subtaskCount
  }, [subtaskCount])

  return (
    <li className="ui-box today-row">
      <div className="today-row-main">
        <label className="today-checkbox-hit">
          <input
            type="checkbox"
            className="today-checkbox"
            checked={completed}
            onChange={() => onToggle(task)}
            aria-label={`「${task.title}」の完了状態を切り替える`}
          />
        </label>
        <button
          type="button"
          className="today-expand"
          aria-expanded={expanded}
          aria-label={`「${task.title}」の詳細を${expanded ? '閉じる' : '開く'}`}
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? '▲' : '▼'}
        </button>
        {isEditing ? (
          <form
            className="today-edit-form"
            onSubmit={(event) => {
              event.preventDefault()
              onEditSave()
            }}
          >
            <input
              className="ui-input today-edit-input"
              aria-label="タスク名を編集"
              value={editingTitle}
              maxLength={TASK_TITLE_MAX_LENGTH}
              onChange={(event) => onEditChange(event.target.value)}
              autoFocus
            />
            <div className="today-actions">
              <button
                type="submit"
                className="ui-button today-small-button"
                aria-label={`「${task.title}」の変更を決定`}
                disabled={!editingTitle.trim()}
              >
                決定
              </button>
              <button
                type="button"
                className="ui-button today-small-button"
                aria-label={`「${task.title}」の編集をキャンセル`}
                onClick={onEditCancel}
              >
                キャンセル
              </button>
            </div>
          </form>
        ) : (
          <>
            <span
              className={completed ? 'today-title completed' : 'today-title'}
            >
              {task.title}
            </span>

            <div className="today-actions today-row-actions">
              {isParentRow && (
                <button
                  type="button"
                  className="ui-button ui-button-strong today-small-button"
                  aria-label={`「${task.title}」をAI分割`}
                  disabled={split.status !== 'idle'}
                  onClick={() => void startSplit()}
                >
                  {split.status === 'loading' ? '分割中…' : 'AI分割'}
                </button>
              )}
              <button
                type="button"
                className="ui-button today-small-button"
                aria-label={`「${task.title}」を編集`}
                onClick={() => onEditStart(task)}
              >
                編集
              </button>
              <button
                type="button"
                className="ui-button today-small-button"
                aria-label={`「${task.title}」を削除`}
                onClick={() => onDelete(task)}
              >
                削除
              </button>
            </div>
          </>
        )}
      </div>

      {expanded && (
        <div className="today-detail">
          <label className="today-deadline">
            予定:
            {dateInput('start', task.scheduledStartDate, '予定日')}
          </label>
          <label className="today-deadline">
            〜{dateInput('end', task.scheduledEndDate, '予定の終了日')}
          </label>
          <label className="today-deadline">
            締切:
            {dateInput('deadline', task.deadlineDate, '締め切り')}
          </label>

          {parent && (
            <span className="today-parent">親タスク: {parent.title}</span>
          )}

          {isParentRow && (
            <button
              type="button"
              className="ui-button today-small-button today-manual-add"
              aria-label={`「${task.title}」に小タスクを手動で追加`}
              onClick={() => setIsAddingSubtask(true)}
            >
              手動で追加
            </button>
          )}

          {isAddingSubtask && (
            <form
              className="today-edit-form today-add-form"
              onSubmit={(e) => {
                e.preventDefault()
                submitSubtaskAdd()
              }}
            >
              <input
                className="ui-input today-edit-input"
                value={newSubtaskTitle}
                maxLength={TASK_TITLE_MAX_LENGTH}
                onChange={(e) => setNewSubtaskTitle(e.target.value)}
                placeholder="小タスクを入力"
                aria-label="追加する小タスクのタイトル"
                autoFocus
              />
              <div className="today-actions">
                <button
                  type="submit"
                  className="ui-button today-small-button"
                  disabled={newSubtaskTitle.trim() === ''}
                >
                  追加
                </button>
                <button
                  type="button"
                  className="ui-button today-small-button"
                  onClick={() => {
                    setIsAddingSubtask(false)
                    setNewSubtaskTitle('')
                  }}
                >
                  キャンセル
                </button>
              </div>
            </form>
          )}

          {split.status === 'editing' && (
            <div className="today-split">
              <SplitCandidateEditor
                drafts={split.drafts}
                failureMessage={split.failureMessage}
                busy={savingSplit}
                allowEmpty={false}
                confirmLabel="小タスクとして追加"
                onChange={(drafts) => setSplit({ ...split, drafts })}
                onConfirm={() => void confirmSplit(split.drafts)}
                onCancel={() => setSplit({ status: 'idle' })}
              />
            </div>
          )}

          {displaySubtasks.length > 0 && (
            <ul className="today-subtasks">
              {displaySubtasks.map((subtask) => (
                <li key={subtask.id} className="today-subtask">
                  <label className="today-checkbox-hit">
                    <input
                      type="checkbox"
                      className="today-checkbox"
                      checked={subtask.completedAt !== null}
                      onChange={() => toggleSubtask(subtask)}
                      aria-label={`「${subtask.title}」の完了状態を切り替える`}
                    />
                  </label>

                  {editingSubtaskId === subtask.id ? (
                    <form
                      className="today-edit-form"
                      onSubmit={(e) => {
                        e.preventDefault()
                        saveSubtaskEdit()
                      }}
                    >
                      <input
                        className="ui-input today-edit-input"
                        value={editingSubtaskTitle}
                        maxLength={TASK_TITLE_MAX_LENGTH}
                        onChange={(e) => setEditingSubtaskTitle(e.target.value)}
                        aria-label="小タスクのタイトル"
                        autoFocus
                      />
                      <div className="today-actions">
                        <button
                          type="submit"
                          className="ui-button today-small-button"
                          disabled={editingSubtaskTitle.trim() === ''}
                        >
                          決定
                        </button>
                        <button
                          type="button"
                          className="ui-button today-small-button"
                          onClick={() => setEditingSubtaskId(null)}
                        >
                          キャンセル
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <span
                        className={
                          subtask.completedAt !== null
                            ? 'today-title completed'
                            : 'today-title'
                        }
                      >
                        {subtask.title}
                      </span>
                      <div className="today-actions today-subtask-actions">
                        <button
                          type="button"
                          className="ui-button today-small-button"
                          aria-label={`「${subtask.title}」を編集`}
                          onClick={() => startSubtaskEdit(subtask)}
                        >
                          編集
                        </button>
                        <button
                          type="button"
                          className="ui-button today-small-button"
                          aria-label={`「${subtask.title}」を削除`}
                          onClick={() =>
                            void runAndReport(() => softDeleteTask(subtask.id))
                          }
                        >
                          削除
                        </button>
                      </div>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  )
}

export default function TodayPage() {
  const { status, tasks, praiseRecords, errorMessage } = useAppData()
  const todayKey = todayLocalDate()
  const [praise, setPraise] = useState<PraiseRecord | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingTitle, setEditingTitle] = useState('')
  const [actionError, setActionError] = useState<string | null>(null)

  const rows = selectTodayRows(tasks, todayKey)
  // 完了したタスクは下に下げる（同じ状態どうしの並びは元の順序を保つ）
  const displayRows = [...rows].sort(
    (a, b) =>
      Number(a.task.completedAt !== null) - Number(b.task.completedAt !== null),
  )
  const completedCount = rows.filter(
    (row) => row.task.completedAt !== null,
  ).length
  const progress =
    rows.length === 0 ? 0 : Math.round((completedCount / rows.length) * 100)
  // 評価を選んだら、保存後の内容（ストアの最新）を表示に使う
  const shownPraise = praise
    ? (praiseRecords.find((record) => record.id === praise.id) ?? praise)
    : null

  const handleToggle = async (task: Task) => {
    setActionError(null)
    try {
      if (task.completedAt !== null) {
        await reopenTask(task.id)
        return
      }
      // 完了は API を待たずに先に保存する（褒め言葉の生成に失敗しても完了は失われない）
      const result = await completeTask(task.id)
      if (!result.changed || !result.isFirstCompletion) return
      if (!isPraiseMilestone(completedCount, completedCount + 1, rows.length)) {
        return
      }
      const parentTitle =
        task.parentId === null
          ? null
          : (tasks.find((t) => t.id === task.parentId)?.title ?? null)
      const record = await generatePraiseForCompletedTask({
        taskId: task.id,
        parentTitle,
      })
      if (record) setPraise(record)
    } catch (error) {
      setActionError(toUserMessage(error))
    }
  }

  // 編集の流れは TaskAddPage と同じ: 編集 → 入力欄＋決定/キャンセル
  const startEdit = (task: Task) => {
    setEditingId(task.id)
    setEditingTitle(task.title)
  }

  const cancelEdit = () => {
    setEditingId(null)
    setEditingTitle('')
  }

  const saveEdit = async () => {
    const trimmedTitle = editingTitle.trim()
    if (!trimmedTitle || editingId === null) return
    try {
      await updateTask(editingId, { title: trimmedTitle })
      cancelEdit()
    } catch (error) {
      setActionError(toUserMessage(error))
    }
  }

  const handleDelete = async (task: Task) => {
    setActionError(null)
    try {
      // 親を削除すると、子も一緒に削除される（論理削除）
      await softDeleteTask(task.id)
      if (editingId === task.id) cancelEdit()
    } catch (error) {
      setActionError(toUserMessage(error))
    }
  }

  const ratePraise = async (rating: PraiseRating) => {
    if (!shownPraise) return
    try {
      await ratePraiseRecord(shownPraise.id, rating)
    } catch (error) {
      setActionError(toUserMessage(error))
    }
  }

  return (
    <main className="page">
      <h1>今日のタスク</h1>

      <div className="today-progress">
        <p className="today-progress-text">
          進捗: {completedCount} / {rows.length} 件完了（{progress}%）
        </p>
        <div
          className="today-progress-track"
          role="progressbar"
          aria-valuenow={progress}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="今日のタスクの進捗"
        >
          <div
            className="today-progress-fill"
            style={{ width: `${progress}%` }}
          />
        </div>
      </div>

      {actionError && (
        <p className="today-error" role="alert">
          {actionError}
        </p>
      )}

      {status === 'loading' ? (
        <p>読み込み中…</p>
      ) : status === 'error' ? (
        <p className="today-error" role="alert">
          {errorMessage}
        </p>
      ) : rows.length === 0 ? (
        <p>
          今日のタスクはありません。「タスク追加」で予定日を今日にすると、ここに表示されます。
        </p>
      ) : (
        <ul className="today-list">
          {displayRows.map((row) => (
            <TaskRow
              key={row.task.id}
              row={row}
              isEditing={editingId === row.task.id}
              editingTitle={editingId === row.task.id ? editingTitle : ''}
              onToggle={(task) => void handleToggle(task)}
              onEditStart={startEdit}
              onEditChange={setEditingTitle}
              onEditSave={() => void saveEdit()}
              onEditCancel={cancelEdit}
              onDelete={(task) => void handleDelete(task)}
              onError={setActionError}
            />
          ))}
        </ul>
      )}

      <PraiseModal open={shownPraise !== null} onClose={() => setPraise(null)}>
        <p>{shownPraise?.message}</p>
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
              aria-pressed={shownPraise?.rating === option.value}
              onClick={() => void ratePraise(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <p className="today-praise-caption">{PRAISE_RATING_CAPTION}</p>
      </PraiseModal>
    </main>
  )
}
