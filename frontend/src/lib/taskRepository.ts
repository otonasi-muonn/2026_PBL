import type {
  LocalDate,
  Task,
  TaskActivity,
  TaskActivityType,
  TaskOrigin,
  TaskPriority,
} from '../types/task'
import { DataOperationError } from './dataErrors'
import { emitDataChanged } from './dataEvents'
import { isLocalDate, nowIso } from './dateUtils'
import { getDb, runWriteTransaction } from './db'
import type { WriteTransaction } from './db'
import { createId } from './id'

// タスクと行動履歴の読み書き。画面はこのファイルの関数を通してだけタスクを変更する。
// 書き込みはすべて 1 つのトランザクションで行い、確定後に emitDataChanged() で画面へ知らせる。

/** タスク名の最大文字数（バックエンドの API と同じ） */
export const TASK_TITLE_MAX_LENGTH = 100
/** 説明の最大文字数（バックエンドの API と同じ） */
export const TASK_DESCRIPTION_MAX_LENGTH = 500
/**
 * 論理削除したデータを物理削除するまでの日数（暫定）。
 * 4 週間の評価実験の期間中にデータが消えないよう、実験期間より十分長くしている。
 */
export const DELETED_DATA_RETENTION_DAYS = 90

const MS_PER_DAY = 24 * 60 * 60 * 1000

/** 時刻を固定したいとき（テストなど）に now を渡す */
export type ClockOptions = { now?: Date }

/** 新しく登録するタスクの入力 */
export type NewTaskInput = {
  title: string
  description?: string
  scheduledStartDate?: LocalDate | null
  scheduledEndDate?: LocalDate | null
  deadlineDate?: LocalDate | null
  origin?: TaskOrigin
}

/** 編集する項目（undefined の項目は変更しない。日付を消すときは null を渡す） */
export type TaskUpdate = {
  title?: string
  description?: string
  scheduledStartDate?: LocalDate | null
  scheduledEndDate?: LocalDate | null
  deadlineDate?: LocalDate | null
  sortOrder?: number
  priority?: TaskPriority
}

export type CompleteTaskResult = {
  task: Task
  /** 状態が変わったか（すでに完了済みなら false で、履歴も増えない） */
  changed: boolean
  /** このタスクの初めての完了か（再開後の再完了なら false） */
  isFirstCompletion: boolean
}

export type ReopenTaskResult = { task: Task; changed: boolean }

/** 物理削除・完全削除で消した件数 */
export type RemovedCounts = {
  tasks: number
  taskActivities: number
  praiseRecords: number
}

export type PurgeResult = RemovedCounts & { calendarEvents: number }

// ---- 入力の検証と正規化（画面の入力チェックでも使う） ----

/** タスク名の前後の空白を除き、1〜100 文字か確かめる */
export function normalizeTaskTitle(title: string): string {
  const value = title.trim()
  if (value.length === 0 || value.length > TASK_TITLE_MAX_LENGTH) {
    throw new DataOperationError(
      'invalid',
      `タスク名は1〜${TASK_TITLE_MAX_LENGTH}文字で入力してください`,
    )
  }
  return value
}

/** 説明の前後の空白を除き、500 文字以内か確かめる */
export function normalizeTaskDescription(description = ''): string {
  const value = description.trim()
  if (value.length > TASK_DESCRIPTION_MAX_LENGTH) {
    throw new DataOperationError(
      'invalid',
      `説明は${TASK_DESCRIPTION_MAX_LENGTH}文字以内で入力してください`,
    )
  }
  return value
}

/** 任意の日付を確かめる（未入力の '' は null として扱う） */
export function normalizeOptionalDate(
  value: LocalDate | null | undefined,
  label: string,
): LocalDate | null {
  if (value === null || value === undefined || value === '') return null
  if (!isLocalDate(value)) {
    throw new DataOperationError('invalid', `${label}の日付が正しくありません`)
  }
  return value
}

/**
 * 予定の開始日・終了日をそろえる。
 * - 両方未設定 → 両方 null（予定なし）
 * - 片方だけ → もう片方に同じ日を入れる（単一日の予定）
 * - 開始日が終了日より後 → エラー
 */
export function normalizeSchedule(
  start: LocalDate | null | undefined,
  end: LocalDate | null | undefined,
): Pick<Task, 'scheduledStartDate' | 'scheduledEndDate'> {
  const startDate = normalizeOptionalDate(start, '予定の開始日')
  const endDate = normalizeOptionalDate(end, '予定の終了日')
  const first = startDate ?? endDate
  const last = endDate ?? startDate
  if (first === null || last === null) {
    return { scheduledStartDate: null, scheduledEndDate: null }
  }
  if (first > last) {
    throw new DataOperationError(
      'invalid',
      '予定の開始日は終了日と同じか、それより前にしてください',
    )
  }
  return { scheduledStartDate: first, scheduledEndDate: last }
}

function toNewTaskFields(input: NewTaskInput) {
  const origin = input.origin ?? 'manual'
  if (origin !== 'manual' && origin !== 'ai_split') {
    throw new DataOperationError('invalid', 'タスクの種類が正しくありません')
  }
  return {
    title: normalizeTaskTitle(input.title),
    description: normalizeTaskDescription(input.description),
    ...normalizeSchedule(input.scheduledStartDate, input.scheduledEndDate),
    deadlineDate: normalizeOptionalDate(input.deadlineDate, '締切'),
    priority: 'normal' as TaskPriority,
    origin,
  }
}

function nextSortOrder(tasks: Task[]): number {
  return tasks.reduce((max, task) => Math.max(max, task.sortOrder + 1), 0)
}

function notFound(): DataOperationError {
  return new DataOperationError('not_found', 'タスクが見つかりません')
}

// ---- 読み取り ----

/** 論理削除されていないタスクをすべて返す */
export async function listTasks(): Promise<Task[]> {
  const db = await getDb()
  const tasks = await db.getAll('tasks')
  return tasks.filter((task) => task.deletedAt === null)
}

/** 論理削除済みも含めてすべて返す（研究用データの書き出しで使う） */
export async function listAllTasksIncludingDeleted(): Promise<Task[]> {
  const db = await getDb()
  return db.getAll('tasks')
}

/** id のタスクを返す（論理削除済みも返す） */
export async function getTask(id: string): Promise<Task | undefined> {
  const db = await getDb()
  return db.get('tasks', id)
}

/** すべての行動履歴を返す */
export async function listTaskActivities(): Promise<TaskActivity[]> {
  const db = await getDb()
  return db.getAll('taskActivities')
}

/** 1 つのタスクの行動履歴を返す */
export async function listTaskActivitiesByTaskId(
  taskId: string,
): Promise<TaskActivity[]> {
  const db = await getDb()
  return db.getAllFromIndex('taskActivities', 'byTaskId', taskId)
}

// ---- 登録 ----

/** 親（最上位）のタスクを 1 件登録する */
export async function createTask(
  input: NewTaskInput,
  options: ClockOptions = {},
): Promise<Task> {
  const fields = toNewTaskFields(input)
  const timestamp = nowIso(options.now)
  const task = await runWriteTransaction(['tasks'], async (tx) => {
    const store = tx.objectStore('tasks')
    const all = await store.getAll()
    const created: Task = {
      id: createId(),
      parentId: null,
      ...fields,
      completedAt: null,
      deletedAt: null,
      sortOrder: nextSortOrder(all.filter((t) => t.parentId === null)),
      createdAt: timestamp,
      updatedAt: timestamp,
    }
    await store.add(created)
    return created
  })
  emitDataChanged()
  return task
}

/** 親と子をまとめて登録する（AI 分割の候補を確定したときなど）。どれか 1 件でも不正なら何も登録しない */
export async function createTaskWithChildren(
  parentInput: NewTaskInput,
  childInputs: NewTaskInput[],
  options: ClockOptions = {},
): Promise<{ parent: Task; children: Task[] }> {
  const parentFields = toNewTaskFields(parentInput)
  const childFields = childInputs.map(toNewTaskFields)
  const timestamp = nowIso(options.now)
  const result = await runWriteTransaction(['tasks'], async (tx) => {
    const store = tx.objectStore('tasks')
    const all = await store.getAll()
    const parent: Task = {
      id: createId(),
      parentId: null,
      ...parentFields,
      completedAt: null,
      deletedAt: null,
      sortOrder: nextSortOrder(all.filter((t) => t.parentId === null)),
      createdAt: timestamp,
      updatedAt: timestamp,
    }
    await store.add(parent)
    const children = childFields.map((fields, index): Task => ({
      id: createId(),
      parentId: parent.id,
      ...fields,
      completedAt: null,
      deletedAt: null,
      sortOrder: index,
      createdAt: timestamp,
      updatedAt: timestamp,
    }))
    for (const child of children) await store.add(child)
    return { parent, children }
  })
  emitDataChanged()
  return result
}

/**
 * 既存の親に子を追加する（再分割・手動追加）。既存の子（完了済みを含む）は変更しない。
 * 追加される子は未完了のため、親が完了済みだった場合は親を未完了に戻して状態の矛盾を防ぐ。
 * 親が無い・削除済み・子である場合はエラー（2 階層まで）。
 */
export async function addChildTasks(
  parentId: string,
  childInputs: NewTaskInput[],
  options: ClockOptions = {},
): Promise<Task[]> {
  if (childInputs.length === 0) return []
  const childFields = childInputs.map(toNewTaskFields)
  const timestamp = nowIso(options.now)
  const children = await runWriteTransaction(
    ['tasks', 'taskActivities'],
    async (tx) => {
      const store = tx.objectStore('tasks')
      const parent = await store.get(parentId)
      if (!parent) throw notFound()
      if (parent.deletedAt !== null) {
        throw new DataOperationError(
          'deleted',
          '削除されたタスクには小タスクを追加できません',
        )
      }
      if (parent.parentId !== null) {
        throw new DataOperationError(
          'hierarchy',
          '小タスクの下には小タスクを追加できません（2階層まで）',
        )
      }
      const siblings = await store.index('byParentId').getAll(parentId)
      const firstOrder = nextSortOrder(siblings)
      const created = childFields.map((fields, index): Task => ({
        id: createId(),
        parentId,
        ...fields,
        completedAt: null,
        deletedAt: null,
        sortOrder: firstOrder + index,
        createdAt: timestamp,
        updatedAt: timestamp,
      }))
      for (const child of created) await store.add(child)

      if (parent.completedAt !== null) {
        const activities = tx.objectStore('taskActivities')
        const parentHistory = await activities
          .index('byTaskId')
          .getAll(parent.id)
        const parentOccurredAt = afterLatestActivity(timestamp, parentHistory)
        const nextParent: Task = {
          ...parent,
          completedAt: null,
          updatedAt: parentOccurredAt,
        }
        delete nextParent.cascadedChildIds
        await store.put(nextParent)
        await activities.add(
          newActivity(parent.id, 'reopened', parentOccurredAt),
        )
      }

      return created
    },
  )
  emitDataChanged()
  return children
}

// ---- 編集 ----

/** タスクを編集する。予定は開始日・終了日をそろえ直す */
export async function updateTask(
  id: string,
  update: TaskUpdate,
  options: ClockOptions = {},
): Promise<Task> {
  const timestamp = nowIso(options.now)
  const task = await runWriteTransaction(['tasks'], async (tx) => {
    const store = tx.objectStore('tasks')
    const current = await store.get(id)
    if (!current) throw notFound()
    if (current.deletedAt !== null) {
      throw new DataOperationError(
        'deleted',
        '削除されたタスクは編集できません',
      )
    }
    const next: Task = { ...current, updatedAt: timestamp }
    if (update.title !== undefined) {
      next.title = normalizeTaskTitle(update.title)
    }
    if (update.description !== undefined) {
      next.description = normalizeTaskDescription(update.description)
    }
    if (
      update.scheduledStartDate !== undefined ||
      update.scheduledEndDate !== undefined
    ) {
      Object.assign(
        next,
        normalizeSchedule(
          update.scheduledStartDate !== undefined
            ? update.scheduledStartDate
            : current.scheduledStartDate,
          update.scheduledEndDate !== undefined
            ? update.scheduledEndDate
            : current.scheduledEndDate,
        ),
      )
    }
    if (update.deadlineDate !== undefined) {
      next.deadlineDate = normalizeOptionalDate(update.deadlineDate, '締切')
    }
    if (update.sortOrder !== undefined) {
      if (!Number.isFinite(update.sortOrder)) {
        throw new DataOperationError('invalid', '並び順が正しくありません')
      }
      next.sortOrder = update.sortOrder
    }
    if (update.priority !== undefined) {
      next.priority = normalizePriority(update.priority)
    }
    await store.put(next)
    return next
  })
  emitDataChanged()
  return task
}

function normalizePriority(priority: TaskPriority): TaskPriority {
  if (
    priority !== 'highest' &&
    priority !== 'normal' &&
    priority !== 'lowest'
  ) {
    throw new DataOperationError('invalid', '優先度が正しくありません')
  }
  return priority
}

/**
 * 優先度を設定する。最優先・最低は全体で1件ずつに保つため、
 * 同じ優先度が付いた他のタスクは通常に戻す（1つのトランザクションでまとめて行う）
 */
export async function setTaskPriority(
  id: string,
  priority: TaskPriority,
  options: ClockOptions = {},
): Promise<Task> {
  const value = normalizePriority(priority)
  const timestamp = nowIso(options.now)
  const task = await runWriteTransaction(['tasks'], async (tx) => {
    const store = tx.objectStore('tasks')
    const current = await store.get(id)
    if (!current) throw notFound()
    if (current.deletedAt !== null) {
      throw new DataOperationError(
        'deleted',
        '削除されたタスクは編集できません',
      )
    }
    if (value !== 'normal') {
      const all = await store.getAll()
      for (const other of all) {
        if (
          other.id !== id &&
          other.deletedAt === null &&
          other.priority === value
        ) {
          await store.put({
            ...other,
            priority: 'normal',
            updatedAt: timestamp,
          })
        }
      }
    }
    const next: Task = { ...current, priority: value, updatedAt: timestamp }
    await store.put(next)
    return next
  })
  emitDataChanged()
  return task
}

// ---- 完了・再開 ----

function newActivity(
  taskId: string,
  type: TaskActivityType,
  occurredAt: string,
): TaskActivity {
  return { id: createId(), taskId, type, occurredAt }
}

/**
 * 同じタスクの履歴が必ず時刻順に並ぶよう、直前の履歴と同時刻以前になった場合は
 * 直前の 1 ミリ秒後にする（連続した操作や、端末の時計が戻った場合のため）
 */
function afterLatestActivity(
  timestamp: string,
  history: TaskActivity[],
): string {
  const latest = history.reduce(
    (max, activity) => (activity.occurredAt > max ? activity.occurredAt : max),
    '',
  )
  if (latest === '' || timestamp > latest) return timestamp
  return new Date(Date.parse(latest) + 1).toISOString()
}

/**
 * タスクを完了にする。完了済みなら何もしない（履歴も増やさない）。
 * - 親タスクを完了にした場合は、所属する未完了の子タスクもすべて完了にし、
 *   一括完了で変更した子の id を記録しておく（以前から完了していた子の完了日時・履歴は変更しない）。
 *   変更前の保存データで親のみ完了済み・未完了の子が残っている場合も、親の過去の完了日時を維持したまま残りの子を完了にする。
 * - 子タスクを完了にした結果、同じ親の有効な子タスクがすべて完了になった場合は、未完了の親も自動で完了にする。
 */
export async function completeTask(
  id: string,
  options: ClockOptions = {},
): Promise<CompleteTaskResult> {
  const timestamp = nowIso(options.now)
  const result = await runWriteTransaction(
    ['tasks', 'taskActivities'],
    async (tx): Promise<CompleteTaskResult> => {
      const tasks = tx.objectStore('tasks')
      const current = await tasks.get(id)
      if (!current) throw notFound()
      if (current.deletedAt !== null) {
        throw new DataOperationError(
          'deleted',
          '削除されたタスクは完了できません',
        )
      }
      const activities = tx.objectStore('taskActivities')

      if (current.completedAt !== null) {
        if (current.parentId !== null) {
          return { task: current, changed: false, isFirstCompletion: false }
        }
        const children = await tasks.index('byParentId').getAll(id)
        const uncompletedChildren = children.filter(
          (child) => child.deletedAt === null && child.completedAt === null,
        )
        if (uncompletedChildren.length === 0) {
          return { task: current, changed: false, isFirstCompletion: false }
        }
        const cascadedChildIds = uncompletedChildren.map((child) => child.id)
        for (const child of uncompletedChildren) {
          const childHistory = await activities
            .index('byTaskId')
            .getAll(child.id)
          const childOccurredAt = afterLatestActivity(timestamp, childHistory)
          await tasks.put({
            ...child,
            completedAt: childOccurredAt,
            updatedAt: childOccurredAt,
          })
          await activities.add(
            newActivity(child.id, 'completed', childOccurredAt),
          )
        }
        // 変更前に記録された親自身の completedAt は消さずに維持する
        const next: Task = {
          ...current,
          cascadedChildIds,
          updatedAt: afterLatestActivity(
            timestamp,
            await activities.index('byTaskId').getAll(id),
          ),
        }
        await tasks.put(next)
        return { task: next, changed: true, isFirstCompletion: false }
      }

      const history = await activities.index('byTaskId').getAll(id)
      const isFirstCompletion = !history.some((a) => a.type === 'completed')
      const occurredAt = afterLatestActivity(timestamp, history)

      let cascadedChildIds: string[] | undefined
      if (current.parentId === null) {
        const children = await tasks.index('byParentId').getAll(id)
        const uncompletedChildren = children.filter(
          (child) => child.deletedAt === null && child.completedAt === null,
        )
        cascadedChildIds = uncompletedChildren.map((child) => child.id)
        for (const child of uncompletedChildren) {
          const childHistory = await activities
            .index('byTaskId')
            .getAll(child.id)
          const childOccurredAt = afterLatestActivity(timestamp, childHistory)
          await tasks.put({
            ...child,
            completedAt: childOccurredAt,
            updatedAt: childOccurredAt,
          })
          await activities.add(
            newActivity(child.id, 'completed', childOccurredAt),
          )
        }
      }

      const next: Task = {
        ...current,
        completedAt: occurredAt,
        ...(cascadedChildIds !== undefined ? { cascadedChildIds } : {}),
        updatedAt: occurredAt,
      }
      await tasks.put(next)
      await activities.add(newActivity(id, 'completed', occurredAt))

      if (current.parentId !== null) {
        const siblings = await tasks
          .index('byParentId')
          .getAll(current.parentId)
        const activeSiblings = siblings.filter(
          (sibling) => sibling.deletedAt === null,
        )
        const allSiblingsDone =
          activeSiblings.length > 0 &&
          activeSiblings.every(
            (sibling) => sibling.id === id || sibling.completedAt !== null,
          )
        if (allSiblingsDone) {
          const parent = await tasks.get(current.parentId)
          if (
            parent &&
            parent.deletedAt === null &&
            parent.completedAt === null
          ) {
            const parentHistory = await activities
              .index('byTaskId')
              .getAll(parent.id)
            const parentOccurredAt = afterLatestActivity(
              timestamp,
              parentHistory,
            )
            await tasks.put({
              ...parent,
              completedAt: parentOccurredAt,
              cascadedChildIds: [id],
              updatedAt: parentOccurredAt,
            })
            await activities.add(
              newActivity(parent.id, 'completed', parentOccurredAt),
            )
          }
        }
      }

      return { task: next, changed: true, isFirstCompletion }
    },
  )
  if (result.changed) emitDataChanged()
  return result
}

/**
 * 完了を取り消して未完了に戻す。未完了なら何もしない（履歴も増やさない）。
 * - 親タスクの完了を取り消した場合は、一括完了時に連動して完了した子タスクのみ未完了に戻し、
 *   以前から完了していた子タスクの記録は維持する。
 * - 完了済みの親に属する子タスクを未完了に戻した場合は、親も未完了に戻す（他の子は維持する）。
 */
export async function reopenTask(
  id: string,
  options: ClockOptions = {},
): Promise<ReopenTaskResult> {
  const timestamp = nowIso(options.now)
  const result = await runWriteTransaction(
    ['tasks', 'taskActivities'],
    async (tx): Promise<ReopenTaskResult> => {
      const tasks = tx.objectStore('tasks')
      const current = await tasks.get(id)
      if (!current) throw notFound()
      if (current.deletedAt !== null) {
        throw new DataOperationError(
          'deleted',
          '削除されたタスクは未完了に戻せません',
        )
      }
      if (current.completedAt === null) {
        return { task: current, changed: false }
      }
      const activities = tx.objectStore('taskActivities')
      const history = await activities.index('byTaskId').getAll(id)
      const occurredAt = afterLatestActivity(timestamp, history)
      const { cascadedChildIds, ...restCurrent } = current
      const next: Task = {
        ...restCurrent,
        completedAt: null,
        updatedAt: occurredAt,
      }
      await tasks.put(next)
      await activities.add(newActivity(id, 'reopened', occurredAt))

      if (current.parentId === null) {
        for (const childId of cascadedChildIds ?? []) {
          const child = await tasks.get(childId)
          if (
            !child ||
            child.parentId !== id ||
            child.deletedAt !== null ||
            child.completedAt === null
          ) {
            continue
          }
          const childHistory = await activities
            .index('byTaskId')
            .getAll(child.id)
          const childOccurredAt = afterLatestActivity(timestamp, childHistory)
          await tasks.put({
            ...child,
            completedAt: null,
            updatedAt: childOccurredAt,
          })
          await activities.add(
            newActivity(child.id, 'reopened', childOccurredAt),
          )
        }
      } else {
        const parent = await tasks.get(current.parentId)
        if (
          parent &&
          parent.deletedAt === null &&
          parent.completedAt !== null
        ) {
          const parentHistory = await activities
            .index('byTaskId')
            .getAll(parent.id)
          const parentOccurredAt = afterLatestActivity(timestamp, parentHistory)
          const nextParent: Task = {
            ...parent,
            completedAt: null,
            updatedAt: parentOccurredAt,
          }
          delete nextParent.cascadedChildIds
          await tasks.put(nextParent)
          await activities.add(
            newActivity(parent.id, 'reopened', parentOccurredAt),
          )
        }
      }

      return { task: next, changed: true }
    },
  )
  if (result.changed) emitDataChanged()
  return result
}

// ---- 削除 ----

/**
 * 論理削除（通常の削除操作）。deletedAt を入れて通常の画面に出さないようにする。
 * 親を削除すると、まだ削除されていない子にも同じ deletedAt を入れる（子が孤立しないように）。
 */
export async function softDeleteTask(
  id: string,
  options: ClockOptions = {},
): Promise<{ deletedIds: string[] }> {
  const timestamp = nowIso(options.now)
  const deletedIds = await runWriteTransaction(['tasks'], async (tx) => {
    const store = tx.objectStore('tasks')
    const current = await store.get(id)
    if (!current) throw notFound()
    if (current.deletedAt !== null) return []
    const targets: Task[] = [current]
    if (current.parentId === null) {
      const children = await store.index('byParentId').getAll(id)
      targets.push(...children.filter((child) => child.deletedAt === null))
    }
    for (const task of targets) {
      await store.put({ ...task, deletedAt: timestamp, updatedAt: timestamp })
    }
    return targets.map((task) => task.id)
  })
  if (deletedIds.length > 0) emitDataChanged()
  return { deletedIds }
}

/** タスクと、その行動履歴・褒め記録を完全に消す（同じトランザクションの中で使う） */
async function removeTasksWithRelatedRecords(
  tx: WriteTransaction,
  taskIds: string[],
): Promise<RemovedCounts> {
  const counts: RemovedCounts = {
    tasks: 0,
    taskActivities: 0,
    praiseRecords: 0,
  }
  const tasks = tx.objectStore('tasks')
  const activities = tx.objectStore('taskActivities')
  const praiseRecords = tx.objectStore('praiseRecords')
  for (const taskId of taskIds) {
    if (await tasks.getKey(taskId)) {
      await tasks.delete(taskId)
      counts.tasks += 1
    }
    const activityKeys = await activities.index('byTaskId').getAllKeys(taskId)
    for (const key of activityKeys) await activities.delete(key)
    counts.taskActivities += activityKeys.length
    const praiseKeys = await praiseRecords.index('byTaskId').getAllKeys(taskId)
    for (const key of praiseKeys) await praiseRecords.delete(key)
    counts.praiseRecords += praiseKeys.length
  }
  return counts
}

/**
 * 完全削除（利用者が明示的に選んだときだけ使う。通常の削除は softDeleteTask）。
 * タスクとその子、それらの行動履歴・褒め記録を、保持期間を待たずにすぐ消す。
 */
export async function hardDeleteTask(id: string): Promise<RemovedCounts> {
  const counts = await runWriteTransaction(
    ['tasks', 'taskActivities', 'praiseRecords'],
    async (tx) => {
      const store = tx.objectStore('tasks')
      const current = await store.get(id)
      if (!current) return { tasks: 0, taskActivities: 0, praiseRecords: 0 }
      const ids = [id]
      if (current.parentId === null) {
        ids.push(...(await store.index('byParentId').getAllKeys(id)))
      }
      return removeTasksWithRelatedRecords(tx, ids)
    },
  )
  if (counts.tasks > 0) emitDataChanged()
  return counts
}

/**
 * 論理削除から保持期間（既定 90 日）を過ぎたデータを物理削除する（起動時に呼ぶ）。
 * タスクとその子、それらの行動履歴・褒め記録、期限切れの私的な予定を消す。
 */
export async function purgeExpiredDeletedData(
  options: ClockOptions & { retentionDays?: number } = {},
): Promise<PurgeResult> {
  const now = options.now ?? new Date()
  const retentionDays = options.retentionDays ?? DELETED_DATA_RETENTION_DAYS
  const cutoff = new Date(now.getTime() - retentionDays * MS_PER_DAY)
  return purgeDeletedData(IDBKeyRange.upperBound(cutoff.toISOString()))
}

/**
 * 論理削除済みのデータを、保持期間を待たずにすべて完全削除する。
 * 削除日時では絞り込まない（端末の時計が戻って削除日時が「未来」になっていても消す）。
 */
export function purgeAllDeletedDataNow(): Promise<PurgeResult> {
  return purgeDeletedData(undefined)
}

/**
 * 論理削除済みのデータを物理削除する。
 * range で削除日時を絞り込む（undefined なら論理削除済みのものすべて）。
 * byDeletedAt インデックスには deletedAt が null の有効なデータは入っていない。
 */
async function purgeDeletedData(
  range: IDBKeyRange | undefined,
): Promise<PurgeResult> {
  const result = await runWriteTransaction(
    ['tasks', 'taskActivities', 'praiseRecords', 'calendarEvents'],
    async (tx): Promise<PurgeResult> => {
      const tasks = tx.objectStore('tasks')
      const expired = await tasks.index('byDeletedAt').getAll(range)
      const ids = new Set(expired.map((task) => task.id))
      for (const task of expired) {
        if (task.parentId !== null) continue
        // 親を消すときは子も必ず消す（子だけが残らないように）
        const childIds = await tasks.index('byParentId').getAllKeys(task.id)
        for (const childId of childIds) ids.add(childId)
      }
      const removed = await removeTasksWithRelatedRecords(tx, [...ids])

      const events = tx.objectStore('calendarEvents')
      const expiredEventKeys = await events
        .index('byDeletedAt')
        .getAllKeys(range)
      for (const key of expiredEventKeys) await events.delete(key)
      return { ...removed, calendarEvents: expiredEventKeys.length }
    },
  )
  if (result.tasks > 0 || result.calendarEvents > 0) emitDataChanged()
  return result
}
