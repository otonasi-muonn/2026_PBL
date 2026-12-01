import type { PraiseRecord } from '../types/praise'
import type { IsoDateTime, LocalDate, Task, TaskActivity } from '../types/task'
import { isoToLocalDate } from './dateUtils'
import { getDb } from './db'
import { getOrCreateParticipantId } from './participant'
import { DELETED_DATA_RETENTION_DAYS } from './taskRepository'

// 研究用データ（JSON）の組み立て。利用者が自分でダウンロードして提出する（自動送信はしない）。
// タスク名・説明・褒め言葉の本文などの自由記述は含めない。項目は 1 つずつ明示して取り出す
// （元のオブジェクトを丸ごとコピーすると、将来追加した自由記述の項目まで出てしまうため）。

/** 形式を変えたら上げる（アンケートを追加するときなど） */
export const RESEARCH_EXPORT_SCHEMA_VERSION = 1
export const RESEARCH_EXPORT_KIND = 'pbl-todo-research-export'

export type ResearchTask = {
  id: string
  parentId: string | null
  origin: Task['origin']
  scheduledStartDate: LocalDate | null
  scheduledEndDate: LocalDate | null
  deadlineDate: LocalDate | null
  createdAt: IsoDateTime
  updatedAt: IsoDateTime
  completedAt: IsoDateTime | null
  deletedAt: IsoDateTime | null
  /** 初めて完了した日時（再完了しても変わらない）。一度も完了していなければ null */
  firstCompletedAt: IsoDateTime | null
}

export type ResearchTaskActivity = {
  id: string
  taskId: string
  type: TaskActivity['type']
  occurredAt: IsoDateTime
}

export type ResearchPraiseRecord = {
  id: string
  taskId: string
  tone: PraiseRecord['tone']
  source: PraiseRecord['source']
  createdAt: IsoDateTime
  rating: PraiseRecord['rating']
  ratedAt: IsoDateTime | null
}

/** ローカル日付ごとの集計（元データから再計算できる補助） */
export type ResearchDailySummary = {
  date: LocalDate
  tasksCreated: number
  tasksDeleted: number
  /** 初回完了の件数（1 タスク 1 回だけ数える） */
  firstCompletions: number
  /** 完了操作の件数（再完了も数える） */
  completionEvents: number
  reopenEvents: number
  praiseShown: number
  praiseRated: number
}

export type ResearchTotals = {
  tasks: number
  parentTasks: number
  childTasks: number
  aiSplitTasks: number
  deletedTasks: number
  /** 書き出し時点で完了しているタスク */
  completedTasks: number
  /** 一度でも完了したことがあるタスク */
  everCompletedTasks: number
  completionEvents: number
  reopenEvents: number
  praiseRecords: number
  praiseBySource: Record<PraiseRecord['source'], number>
  praiseRatings: Record<NonNullable<PraiseRecord['rating']>, number> & {
    unrated: number
  }
}

export type ResearchExport = {
  schemaVersion: typeof RESEARCH_EXPORT_SCHEMA_VERSION
  kind: typeof RESEARCH_EXPORT_KIND
  participantId: string
  exportedAt: IsoDateTime
  environment: {
    /** 日別集計に使ったタイムゾーン */
    timeZone: string
    utcOffsetMinutes: number
    /** 'production' 以外は開発中の確認で作ったデータ */
    appMode: string
  }
  privacy: {
    freeTextIncluded: false
    logicallyDeletedTasksIncluded: true
    deletedDataRetentionDays: number
  }
  tasks: ResearchTask[]
  taskActivities: ResearchTaskActivity[]
  praiseRecords: ResearchPraiseRecord[]
  dailySummary: ResearchDailySummary[]
  totals: ResearchTotals
}

export type ResearchExportSource = {
  participantId: string
  /** 論理削除済みを含むすべてのタスク */
  tasks: Task[]
  taskActivities: TaskActivity[]
  praiseRecords: PraiseRecord[]
  exportedAt: Date
  timeZone: string
  appMode: string
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** 日時の順。同じ日時なら id の順（書き出すたびに同じ並びにするため） */
function byIso<T extends { id: string }>(getIso: (item: T) => string) {
  return (a: T, b: T) =>
    compareText(getIso(a), getIso(b)) || compareText(a.id, b.id)
}

/** 作成日時の順。同時に作った親と子は親 → 子（子どうしは並び順）の順 */
function compareTasksForExport(a: Task, b: Task): number {
  return (
    compareText(a.createdAt, b.createdAt) ||
    Number(a.parentId !== null) - Number(b.parentId !== null) ||
    a.sortOrder - b.sortOrder ||
    compareText(a.id, b.id)
  )
}

/** 書き出す内容を組み立てる（IndexedDB を使わない純粋関数） */
export function buildResearchExport(
  source: ResearchExportSource,
): ResearchExport {
  const activities = [...source.taskActivities].sort(
    byIso((activity) => activity.occurredAt),
  )
  const firstCompletedAt = new Map<string, IsoDateTime>()
  for (const activity of activities) {
    if (
      activity.type === 'completed' &&
      !firstCompletedAt.has(activity.taskId)
    ) {
      firstCompletedAt.set(activity.taskId, activity.occurredAt)
    }
  }

  const tasks: ResearchTask[] = [...source.tasks]
    .sort(compareTasksForExport)
    .map((task) => ({
      id: task.id,
      parentId: task.parentId,
      origin: task.origin,
      scheduledStartDate: task.scheduledStartDate,
      scheduledEndDate: task.scheduledEndDate,
      deadlineDate: task.deadlineDate,
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
      completedAt: task.completedAt,
      deletedAt: task.deletedAt,
      firstCompletedAt: firstCompletedAt.get(task.id) ?? null,
    }))

  const taskActivities: ResearchTaskActivity[] = activities.map((activity) => ({
    id: activity.id,
    taskId: activity.taskId,
    type: activity.type,
    occurredAt: activity.occurredAt,
  }))

  const praiseRecords: ResearchPraiseRecord[] = [...source.praiseRecords]
    .sort(byIso((record) => record.createdAt))
    .map((record) => ({
      id: record.id,
      taskId: record.taskId,
      tone: record.tone,
      source: record.source,
      createdAt: record.createdAt,
      rating: record.rating,
      ratedAt: record.ratedAt,
    }))

  const exportedAt = source.exportedAt.toISOString()
  return {
    schemaVersion: RESEARCH_EXPORT_SCHEMA_VERSION,
    kind: RESEARCH_EXPORT_KIND,
    participantId: source.participantId,
    exportedAt,
    environment: {
      timeZone: source.timeZone,
      utcOffsetMinutes: -source.exportedAt.getTimezoneOffset(),
      appMode: source.appMode,
    },
    privacy: {
      freeTextIncluded: false,
      logicallyDeletedTasksIncluded: true,
      deletedDataRetentionDays: DELETED_DATA_RETENTION_DAYS,
    },
    tasks,
    taskActivities,
    praiseRecords,
    dailySummary: summarizeByDate(tasks, taskActivities, praiseRecords),
    totals: summarizeTotals(tasks, taskActivities, praiseRecords),
  }
}

function summarizeByDate(
  tasks: ResearchTask[],
  activities: ResearchTaskActivity[],
  praiseRecords: ResearchPraiseRecord[],
): ResearchDailySummary[] {
  const days = new Map<LocalDate, ResearchDailySummary>()
  const count = (
    iso: IsoDateTime | null,
    key: Exclude<keyof ResearchDailySummary, 'date'>,
  ) => {
    if (iso === null) return
    // 日単位の集計は共通の変換関数で、端末のタイムゾーンのローカル日付にそろえる
    const date = isoToLocalDate(iso)
    const day = days.get(date) ?? {
      date,
      tasksCreated: 0,
      tasksDeleted: 0,
      firstCompletions: 0,
      completionEvents: 0,
      reopenEvents: 0,
      praiseShown: 0,
      praiseRated: 0,
    }
    day[key] += 1
    days.set(date, day)
  }
  for (const task of tasks) {
    count(task.createdAt, 'tasksCreated')
    count(task.deletedAt, 'tasksDeleted')
    count(task.firstCompletedAt, 'firstCompletions')
  }
  for (const activity of activities) {
    count(
      activity.occurredAt,
      activity.type === 'completed' ? 'completionEvents' : 'reopenEvents',
    )
  }
  for (const record of praiseRecords) {
    count(record.createdAt, 'praiseShown')
    count(record.ratedAt, 'praiseRated')
  }
  return [...days.values()].sort((a, b) => (a.date < b.date ? -1 : 1))
}

function summarizeTotals(
  tasks: ResearchTask[],
  activities: ResearchTaskActivity[],
  praiseRecords: ResearchPraiseRecord[],
): ResearchTotals {
  return {
    tasks: tasks.length,
    parentTasks: tasks.filter((task) => task.parentId === null).length,
    childTasks: tasks.filter((task) => task.parentId !== null).length,
    aiSplitTasks: tasks.filter((task) => task.origin === 'ai_split').length,
    deletedTasks: tasks.filter((task) => task.deletedAt !== null).length,
    completedTasks: tasks.filter((task) => task.completedAt !== null).length,
    everCompletedTasks: tasks.filter((task) => task.firstCompletedAt !== null)
      .length,
    completionEvents: activities.filter((a) => a.type === 'completed').length,
    reopenEvents: activities.filter((a) => a.type === 'reopened').length,
    praiseRecords: praiseRecords.length,
    praiseBySource: {
      api: praiseRecords.filter((r) => r.source === 'api').length,
      fallback: praiseRecords.filter((r) => r.source === 'fallback').length,
    },
    praiseRatings: {
      good: praiseRecords.filter((r) => r.rating === 'good').length,
      neutral: praiseRecords.filter((r) => r.rating === 'neutral').length,
      bad: praiseRecords.filter((r) => r.rating === 'bad').length,
      unrated: praiseRecords.filter((r) => r.rating === null).length,
    },
  }
}

/**
 * タスク・行動履歴・褒め記録を 1 つの読み取りトランザクションで読み出す。
 * 別々に読むと、間に別のタブの完了・再開・削除が入り、状態と履歴が別の時点のものになるため。
 */
async function readResearchRecords() {
  const db = await getDb()
  const tx = db.transaction(
    ['tasks', 'taskActivities', 'praiseRecords'],
    'readonly',
  )
  const [tasks, taskActivities, praiseRecords] = await Promise.all([
    tx.objectStore('tasks').getAll(),
    tx.objectStore('taskActivities').getAll(),
    tx.objectStore('praiseRecords').getAll(),
  ])
  await tx.done
  return { tasks, taskActivities, praiseRecords }
}

/** IndexedDB から読み出して、書き出す内容を組み立てる */
export async function collectResearchExport(options: {
  appMode: string
  now?: Date
}): Promise<ResearchExport> {
  const participantId = await getOrCreateParticipantId()
  const { tasks, taskActivities, praiseRecords } = await readResearchRecords()
  return buildResearchExport({
    participantId,
    tasks,
    taskActivities,
    praiseRecords,
    exportedAt: options.now ?? new Date(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    appMode: options.appMode,
  })
}

/** JSON の文字列にする（提出用に読みやすい形で整形する） */
export function serializeResearchExport(data: ResearchExport): string {
  return `${JSON.stringify(data, null, 2)}\n`
}

/** ダウンロードするファイル名（例: pbl-research-1a2b3c4d-20261202.json） */
export function researchExportFileName(data: ResearchExport): string {
  const date = isoToLocalDate(data.exportedAt).replaceAll('-', '')
  return `pbl-research-${data.participantId.slice(0, 8)}-${date}.json`
}
