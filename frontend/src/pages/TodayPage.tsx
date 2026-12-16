import { useEffect, useRef, useState } from 'react'
import PraiseModal from '../components/PraiseModal'
import SplitCandidateEditor from '../components/SplitCandidateEditor'
import { useAppData } from '../hooks/useAppData'
import { useToday } from '../hooks/useToday'
import { requestTaskSplit } from '../lib/api'
import { toUserMessage } from '../lib/dataErrors'
import { isLocalDate, todayLocalDate } from '../lib/dateUtils'
import { runExclusive } from '../lib/exclusive'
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
  completeParentTask,
  completeTask,
  getTask,
  listTasks,
  reopenParentTask,
  reopenTask,
  setTaskPriority,
  softDeleteTask,
  TASK_TITLE_MAX_LENGTH,
  updateTask,
} from '../lib/taskRepository'
import type { TaskUpdate } from '../lib/taskRepository'
import type { TodayRow } from '../lib/todayRules'
import {
  isPraiseMilestone,
  selectTodayRows,
  todayProgress,
  todayRowProgress,
} from '../lib/todayRules'
import type { PraiseRating, PraiseRecord } from '../types/praise'
import type { LocalDate, Task, TaskPriority } from '../types/task'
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

/** 優先度の選択肢（詳細の中の切り替え、左から最優先・通常・最低） */
const PRIORITY_OPTIONS: { value: TaskPriority; label: string }[] = [
  { value: 'highest', label: '最優先' },
  { value: 'normal', label: '通常' },
  { value: 'lowest', label: '最低' },
]

/** 優先度の値。優先度を持つ前に保存されたタスクは通常として扱う */
function priorityOf(task: Task): TaskPriority {
  return task.priority ?? 'normal'
}

/** 並び替え用: 最優先 → 通常 → 最低 */
function priorityRank(task: Task): number {
  const priority = priorityOf(task)
  return priority === 'highest' ? 0 : priority === 'lowest' ? 2 : 1
}

/** 完了・再開の保存を順番に行うためのロックの名前（別のタブとも共有する） */
const TODAY_TOGGLE_LOCK = 'pbl-todo-today-toggle'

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
  /** completed: チェックボックスで選んだ状態（true で完了、false で未完了に戻す） */
  onToggle: (task: Task, completed: boolean) => void
  onEditStart: (task: Task) => void
  onEditChange: (title: string) => void
  onEditSave: () => void
  onEditCancel: () => void
  onDelete: (task: Task) => void
  onPriority: (task: Task, priority: TaskPriority) => void
  /** 行の中の操作（日付・小タスク・分割）の失敗を画面に表示する（null で表示を消す） */
  onError: (message: string | null) => void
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
  onPriority,
  onError,
}: TaskRowProps) {
  const { task, parent, children } = row
  const isParentRow = task.parentId === null
  const completed = task.completedAt !== null
  const priority = priorityOf(task)
  const [expanded, setExpanded] = useState(false)
  // 小タスクのインライン編集は行の中で完結させる
  const [subtaskEdit, setSubtaskEdit] = useState<{
    id: string
    title: string
  } | null>(null)
  // 「手動で追加」の入力欄も行の中で完結させる
  const [subtaskAdd, setSubtaskAdd] = useState<{ title: string } | null>(null)
  // 小タスクの追加を保存している間は「追加」を押せなくする（連打による二重登録を防ぐ）
  const [savingSubtask, setSavingSubtask] = useState(false)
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

  const submitSubtaskAdd = async () => {
    const draft = subtaskAdd
    if (draft === null || draft.title.trim() === '' || savingSubtask) return
    setSavingSubtask(true)
    await runAndReport(async () => {
      await addChildTasks(task.id, [{ title: draft.title, origin: 'manual' }])
      // 保存している間に入力し直したり開き直したりしていたら、そちらは閉じない
      setSubtaskAdd((current) => (current === draft ? null : current))
    })
    setSavingSubtask(false)
  }

  const startSubtaskEdit = (subtask: Task) => {
    setSubtaskEdit({ id: subtask.id, title: subtask.title })
  }

  const saveSubtaskEdit = () => {
    const draft = subtaskEdit
    if (draft === null || draft.title.trim() === '') return
    void runAndReport(async () => {
      await updateTask(draft.id, { title: draft.title })
      // 保存している間に入力し直したり、別の編集を始めたりしていたら、そちらは閉じない
      setSubtaskEdit((current) => (current === draft ? null : current))
    })
  }

  const toggleSubtask = (subtask: Task, completed: boolean) => {
    // 小タスクの完了は、親タスクの完了とは独立している
    void runAndReport(() =>
      completed ? completeTask(subtask.id) : reopenTask(subtask.id),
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
    onError(null)
    try {
      await addChildTasks(task.id, draftsToTaskInputs(drafts))
      setSplit({ status: 'idle' })
    } catch (error) {
      onError(toUserMessage(error))
    } finally {
      setSavingSplit(false)
    }
  }

  // 親タスクの一覧と同じく、完了した小タスクは下に下げ、未完了の中では優先度順にする
  const displaySubtasks = [...children].sort(
    (a, b) =>
      Number(a.completedAt !== null) - Number(b.completedAt !== null) ||
      priorityRank(a) - priorityRank(b),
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
            onChange={(event) => onToggle(task, event.currentTarget.checked)}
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
            {priority === 'highest' && (
              <span className="ui-pill today-priority-pill-hi">★ 最優先</span>
            )}
            {priority === 'lowest' && (
              <span className="ui-pill today-priority-pill-lo">最低</span>
            )}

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
          <span className="today-priority">
            優先度:
            <span
              className="today-priority-seg"
              role="group"
              aria-label={`「${task.title}」の優先度`}
            >
              {PRIORITY_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`today-priority-button today-priority-${option.value}${
                    priority === option.value ? ' selected' : ''
                  }`}
                  aria-pressed={priority === option.value}
                  onClick={() => onPriority(task, option.value)}
                >
                  {option.label}
                </button>
              ))}
            </span>
          </span>

          {parent && (
            <span className="today-parent">親タスク: {parent.title}</span>
          )}

          {isParentRow && (
            <button
              type="button"
              className="ui-button today-small-button today-manual-add"
              aria-label={`「${task.title}」に小タスクを手動で追加`}
              onClick={() =>
                setSubtaskAdd((current) => current ?? { title: '' })
              }
            >
              手動で追加
            </button>
          )}

          {subtaskAdd !== null && (
            <form
              className="today-edit-form today-add-form"
              onSubmit={(e) => {
                e.preventDefault()
                void submitSubtaskAdd()
              }}
            >
              <input
                className="ui-input today-edit-input"
                value={subtaskAdd.title}
                maxLength={TASK_TITLE_MAX_LENGTH}
                onChange={(e) => setSubtaskAdd({ title: e.target.value })}
                placeholder="小タスクを入力"
                aria-label="追加する小タスクのタイトル"
                autoFocus
              />
              <div className="today-actions">
                <button
                  type="submit"
                  className="ui-button today-small-button"
                  disabled={savingSubtask || subtaskAdd.title.trim() === ''}
                >
                  追加
                </button>
                <button
                  type="button"
                  className="ui-button today-small-button"
                  onClick={() => setSubtaskAdd(null)}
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
                      onChange={(event) =>
                        toggleSubtask(subtask, event.currentTarget.checked)
                      }
                      aria-label={`「${subtask.title}」の完了状態を切り替える`}
                    />
                  </label>

                  {subtaskEdit?.id === subtask.id ? (
                    <form
                      className="today-edit-form"
                      onSubmit={(e) => {
                        e.preventDefault()
                        saveSubtaskEdit()
                      }}
                    >
                      <input
                        className="ui-input today-edit-input"
                        value={subtaskEdit.title}
                        maxLength={TASK_TITLE_MAX_LENGTH}
                        onChange={(e) =>
                          setSubtaskEdit({
                            ...subtaskEdit,
                            title: e.target.value,
                          })
                        }
                        aria-label="小タスクのタイトル"
                        autoFocus
                      />
                      <div className="today-actions">
                        <button
                          type="submit"
                          className="ui-button today-small-button"
                          disabled={subtaskEdit.title.trim() === ''}
                        >
                          決定
                        </button>
                        <button
                          type="button"
                          className="ui-button today-small-button"
                          onClick={() => setSubtaskEdit(null)}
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
  const todayKey = useToday()
  // 表示を待っている褒め言葉。先頭を表示し、閉じたら次を表示する
  // （応答が遅れて届いても、表示中・評価中の褒め言葉を入れ替えないため）
  const [praiseQueue, setPraiseQueue] = useState<PraiseRecord[]>([])
  const [editing, setEditing] = useState<{ id: string; title: string } | null>(
    null,
  )
  const [actionError, setActionError] = useState<string | null>(null)

  const rows = selectTodayRows(tasks, todayKey)
  // 完了したタスクは下に下げ、未完了の中では優先度順（最優先が一番上）にする
  // （同じ状態・同じ優先度どうしの並びは元の順序を保つ）
  const displayRows = [...rows].sort(
    (a, b) =>
      Number(a.task.completedAt !== null) -
        Number(b.task.completedAt !== null) ||
      priorityRank(a.task) - priorityRank(b.task),
  )
  // 進捗率は子タスクも含めた重みつき（行ごとに均等割り、行の中は親 2/3・子全体 1/3）。
  // 「件完了」は最後まで終わった行の数
  const { percent: progress } = todayProgress(rows)
  const completedCount = rows.filter((row) => todayRowProgress(row) >= 1).length
  // 評価を選んだら、保存後の内容（ストアの最新）を表示に使う
  const praise = praiseQueue[0] ?? null
  const shownPraise = praise
    ? (praiseRecords.find((record) => record.id === praise.id) ?? praise)
    : null

  /**
   * 完了（completed が true）または再開を保存する。褒め言葉を出す節目を越えたときは true を返す。
   * どちらの操作も、すでにその状態なら何もしない（同じチェックを続けて押しても二重に記録しない）
   */
  const saveToggle = async (task: Task, completed: boolean) => {
    if (!completed) {
      // 親を未完了に戻すときは、親の完了に合わせて完了した子も一緒に
      // 戻す（子が自分で完了していたものはそのまま）
      if (task.parentId === null) {
        await reopenParentTask(task.id)
      } else {
        await reopenTask(task.id)
      }
      return false
    }
    // 節目の判定用に、保存前の進捗（子タスク込みの重みつき）を数えておく
    const before = todayProgress(
      selectTodayRows(await listTasks(), todayLocalDate()),
    )
    // 完了は API を待たずに先に保存する（褒め言葉の生成に失敗しても完了は失われない）。
    // 親タスクの完了は、未完了の子タスクも一緒に完了にする
    const result =
      task.parentId === null
        ? await completeParentTask(task.id)
        : await completeTask(task.id)
    if (!result.changed || !result.isFirstCompletion) return false
    // 節目は、保存した後の最新のデータで今日の進捗を数え直して判定する
    const todayRows = selectTodayRows(await listTasks(), todayLocalDate())
    if (!todayRows.some((row) => row.task.id === task.id)) return false
    const after = todayProgress(todayRows)
    return isPraiseMilestone(before.completed, after.completed, after.total)
  }

  /** 褒め言葉を生成（API が使えなければ固定リスト）して保存し、表示の待ち行列に加える */
  const showPraise = async (task: Task) => {
    try {
      const parentTitle =
        task.parentId === null
          ? null
          : ((await getTask(task.parentId))?.title ?? null)
      const record = await generatePraiseForCompletedTask({
        taskId: task.id,
        parentTitle,
      })
      if (record) setPraiseQueue((queue) => [...queue, record])
    } catch (error) {
      setActionError(toUserMessage(error))
    }
  }

  const handleToggle = (task: Task, completed: boolean) => {
    // 完了・再開の保存と節目の判定は、別のタブも含めて 1 件ずつ順番に行う
    // （続けて操作したときに、保存前の古い件数で節目を判定しないため）
    void runExclusive(TODAY_TOGGLE_LOCK, async () => {
      setActionError(null)
      try {
        const isMilestone = await saveToggle(task, completed)
        // 褒め言葉の生成（API の応答待ち）は順番待ちの外で行い、次の保存を待たせない
        if (isMilestone) void showPraise(task)
      } catch (error) {
        setActionError(toUserMessage(error))
      }
    })
  }

  // 編集の流れは TaskAddPage と同じ: 編集 → 入力欄＋決定/キャンセル
  const startEdit = (task: Task) => {
    setEditing({ id: task.id, title: task.title })
  }

  const saveEdit = async () => {
    const draft = editing
    if (draft === null || !draft.title.trim()) return
    setActionError(null)
    try {
      await updateTask(draft.id, { title: draft.title })
      // 保存している間に入力し直したり、別の編集を始めたりしていたら、そちらは閉じない
      setEditing((current) => (current === draft ? null : current))
    } catch (error) {
      setActionError(toUserMessage(error))
    }
  }

  const handlePriority = async (task: Task, priority: TaskPriority) => {
    if (priorityOf(task) === priority) return
    setActionError(null)
    try {
      // 最優先・最低は1件ずつ。同じ優先度の他のタスクは通常に戻る
      await setTaskPriority(task.id, priority)
    } catch (error) {
      setActionError(toUserMessage(error))
    }
  }

  const handleDelete = async (task: Task) => {
    setActionError(null)
    try {
      // 親を削除すると、子も一緒に削除される（論理削除）
      await softDeleteTask(task.id)
      setEditing((current) => (current?.id === task.id ? null : current))
    } catch (error) {
      setActionError(toUserMessage(error))
    }
  }

  const ratePraise = async (rating: PraiseRating) => {
    if (!shownPraise) return
    setActionError(null)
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
              isEditing={editing?.id === row.task.id}
              editingTitle={editing?.id === row.task.id ? editing.title : ''}
              onToggle={handleToggle}
              onEditStart={startEdit}
              onEditChange={(title) =>
                setEditing((current) => current && { ...current, title })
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
