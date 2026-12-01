import { beforeEach, describe, expect, test } from 'bun:test'
import { at, resetDatabase } from './setup'
import { ratePraiseRecord, savePraiseRecord } from '../src/lib/praiseRepository'
import {
  collectResearchExport,
  RESEARCH_EXPORT_KIND,
  RESEARCH_EXPORT_SCHEMA_VERSION,
  researchExportFileName,
  serializeResearchExport,
} from '../src/lib/researchExport'
import {
  completeTask,
  createTask,
  createTaskWithChildren,
  reopenTask,
  softDeleteTask,
} from '../src/lib/taskRepository'

beforeEach(resetDatabase)

const SECRET_TITLE = '秘密の通院予定'
const SECRET_DESCRIPTION = '個人的なメモ'
const SECRET_PRAISE = 'とても個人的な褒め言葉'

/** 自由記述を含むデータを作る（書き出しに出てはいけない文字列を入れておく） */
async function seed() {
  const { parent, children } = await createTaskWithChildren(
    {
      title: SECRET_TITLE,
      description: SECRET_DESCRIPTION,
      scheduledStartDate: '2026-12-01',
      scheduledEndDate: '2026-12-03',
      deadlineDate: '2026-12-05',
    },
    [
      { title: `${SECRET_TITLE}の子1`, origin: 'ai_split' },
      { title: `${SECRET_TITLE}の子2`, origin: 'ai_split' },
    ],
    { now: at('2026-11-30T23:00:00Z') }, // 日本時間 12/1 08:00
  )
  // 日本時間 12/2 00:30 に完了 → 12/2 の集計になる（UTC では 12/1）
  await completeTask(children[0].id, { now: at('2026-12-01T15:30:00Z') })
  await reopenTask(children[0].id, { now: at('2026-12-01T16:00:00Z') })
  await completeTask(children[0].id, { now: at('2026-12-01T17:00:00Z') })
  const { record } = await savePraiseRecord(
    {
      taskId: children[0].id,
      taskTitleSnapshot: `${SECRET_TITLE}の子1`,
      parentTitleSnapshot: SECRET_TITLE,
      tone: 'gentle',
      message: SECRET_PRAISE,
      source: 'api',
    },
    { now: at('2026-12-01T15:30:01Z') },
  )
  await ratePraiseRecord(record.id, 'good', { now: at('2026-12-01T15:31:00Z') })
  await softDeleteTask(children[1].id, { now: at('2026-12-02T00:00:00Z') })
  return { parent, children }
}

describe('研究用 JSON', () => {
  test('スキーマバージョン・参加者ID・出力日時・環境・方針を含む', async () => {
    const data = await collectResearchExport({
      appMode: 'production',
      now: at('2026-12-02T03:04:05.678Z'),
    })
    expect(data.schemaVersion).toBe(RESEARCH_EXPORT_SCHEMA_VERSION)
    expect(data.kind).toBe(RESEARCH_EXPORT_KIND)
    expect(data.participantId).toMatch(/^[0-9a-f-]{36}$/)
    expect(data.exportedAt).toBe('2026-12-02T03:04:05.678Z')
    expect(data.environment).toEqual({
      timeZone: 'Asia/Tokyo',
      utcOffsetMinutes: 540,
      appMode: 'production',
    })
    expect(data.privacy).toEqual({
      freeTextIncluded: false,
      logicallyDeletedTasksIncluded: true,
      deletedDataRetentionDays: 90,
    })
  })

  test('参加者ID は初回に作られ、書き出すたびに同じ値になる', async () => {
    const first = await collectResearchExport({ appMode: 'production' })
    const second = await collectResearchExport({ appMode: 'production' })
    expect(second.participantId).toBe(first.participantId)
  })

  test('保存したデータが無ければ空（モックデータは混入しない）', async () => {
    const data = await collectResearchExport({ appMode: 'production' })
    expect(data.tasks).toEqual([])
    expect(data.taskActivities).toEqual([])
    expect(data.praiseRecords).toEqual([])
    expect(data.dailySummary).toEqual([])
    expect(data.totals.tasks).toBe(0)
  })

  test('タスク名・説明・褒め言葉の本文などの自由記述を含めない', async () => {
    await seed()
    const text = serializeResearchExport(
      await collectResearchExport({ appMode: 'production' }),
    )
    expect(text).not.toContain(SECRET_TITLE)
    expect(text).not.toContain(SECRET_DESCRIPTION)
    expect(text).not.toContain(SECRET_PRAISE)
    for (const key of ['"title"', '"description"', '"message"', 'Snapshot']) {
      expect(text).not.toContain(key)
    }
  })

  test('決めた項目だけを出力する', async () => {
    await seed()
    const data = await collectResearchExport({ appMode: 'production' })
    expect(Object.keys(data.tasks[0]).sort()).toEqual(
      [
        'id',
        'parentId',
        'origin',
        'scheduledStartDate',
        'scheduledEndDate',
        'deadlineDate',
        'createdAt',
        'updatedAt',
        'completedAt',
        'deletedAt',
        'firstCompletedAt',
      ].sort(),
    )
    expect(Object.keys(data.taskActivities[0]).sort()).toEqual(
      ['id', 'taskId', 'type', 'occurredAt'].sort(),
    )
    expect(Object.keys(data.praiseRecords[0]).sort()).toEqual(
      [
        'id',
        'taskId',
        'tone',
        'source',
        'createdAt',
        'rating',
        'ratedAt',
      ].sort(),
    )
  })

  test('作成・完了・再開と、論理削除済みのタスクを出力する', async () => {
    const { parent, children } = await seed()
    const data = await collectResearchExport({ appMode: 'production' })
    expect(data.tasks.map((t) => t.id)).toEqual([
      parent.id,
      children[0].id,
      children[1].id,
    ])
    const completed = data.tasks.find((t) => t.id === children[0].id)
    // 再完了しても初回完了の日時は変わらない
    expect(completed?.firstCompletedAt).toBe('2026-12-01T15:30:00.000Z')
    expect(completed?.completedAt).toBe('2026-12-01T17:00:00.000Z')
    const deleted = data.tasks.find((t) => t.id === children[1].id)
    expect(deleted?.deletedAt).toBe('2026-12-02T00:00:00.000Z')
    expect(data.taskActivities.map((a) => a.type)).toEqual([
      'completed',
      'reopened',
      'completed',
    ])
    expect(data.praiseRecords[0]).toMatchObject({
      rating: 'good',
      source: 'api',
    })
  })

  test('日別の集計はローカル日付で数え、初回完了は1タスク1回だけ数える', async () => {
    await seed()
    const data = await collectResearchExport({ appMode: 'production' })
    expect(data.dailySummary).toEqual([
      {
        date: '2026-12-01',
        tasksCreated: 3,
        tasksDeleted: 0,
        firstCompletions: 0,
        completionEvents: 0,
        reopenEvents: 0,
        praiseShown: 0,
        praiseRated: 0,
      },
      {
        date: '2026-12-02',
        tasksCreated: 0,
        tasksDeleted: 1,
        firstCompletions: 1,
        completionEvents: 2,
        reopenEvents: 1,
        praiseShown: 1,
        praiseRated: 1,
      },
    ])
    expect(data.totals).toEqual({
      tasks: 3,
      parentTasks: 1,
      childTasks: 2,
      aiSplitTasks: 2,
      deletedTasks: 1,
      completedTasks: 1,
      everCompletedTasks: 1,
      completionEvents: 2,
      reopenEvents: 1,
      praiseRecords: 1,
      praiseBySource: { api: 1, fallback: 0 },
      praiseRatings: { good: 1, neutral: 0, bad: 0, unrated: 0 },
    })
  })

  test('ファイル名は参加者ID の先頭とローカル日付', async () => {
    await createTask({ title: 't' })
    const data = await collectResearchExport({
      appMode: 'production',
      now: at('2026-12-01T15:30:00Z'), // 日本時間 12/2
    })
    expect(researchExportFileName(data)).toBe(
      `pbl-research-${data.participantId.slice(0, 8)}-20261202.json`,
    )
  })
})
