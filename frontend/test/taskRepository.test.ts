import { beforeEach, describe, expect, test } from 'bun:test'
import { at, resetDatabase } from './setup'
import {
  createCalendarEvent,
  softDeleteCalendarEvent,
  listCalendarEvents,
} from '../src/lib/calendarEventRepository'
import { DataOperationError } from '../src/lib/dataErrors'
import { onDataChanged } from '../src/lib/dataEvents'
import { closeDb, getDb } from '../src/lib/db'
import { savePraiseRecord } from '../src/lib/praiseRepository'
import {
  addChildTasks,
  completeTask,
  createTask,
  createTaskWithChildren,
  DELETED_DATA_RETENTION_DAYS,
  getTask,
  hardDeleteTask,
  listAllTasksIncludingDeleted,
  listTaskActivities,
  listTasks,
  purgeAllDeletedDataNow,
  purgeExpiredDeletedData,
  reopenTask,
  softDeleteTask,
  updateTask,
} from '../src/lib/taskRepository'

beforeEach(resetDatabase)

async function expectDataError(
  promise: Promise<unknown>,
  code: DataOperationError['code'],
) {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(DataOperationError)
    expect((error as DataOperationError).code).toBe(code)
    return
  }
  throw new Error('DataOperationError が投げられませんでした')
}

describe('登録と取得', () => {
  test('親タスクと子タスクを登録・取得できる', async () => {
    const { parent, children } = await createTaskWithChildren(
      { title: '卒業研究の中間発表スライドを作る', deadlineDate: '2026-12-11' },
      [
        { title: '構成を書き出す', origin: 'ai_split' },
        { title: '背景のスライドを作る', origin: 'ai_split' },
      ],
    )
    const tasks = await listTasks()
    expect(tasks).toHaveLength(3)
    expect(parent.parentId).toBeNull()
    expect(parent.origin).toBe('manual')
    expect(children.map((c) => c.parentId)).toEqual([parent.id, parent.id])
    expect(children.map((c) => c.sortOrder)).toEqual([0, 1])
    expect(children.map((c) => c.origin)).toEqual(['ai_split', 'ai_split'])
    // 子の日付は親から引き継がない
    expect(children[0].deadlineDate).toBeNull()
    expect(children[0].scheduledStartDate).toBeNull()
    // id は UUID
    expect(parent.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    )
  })

  test('既存の親に子を追加しても、既存の子（完了済みを含む）は変わらない', async () => {
    const { parent, children } = await createTaskWithChildren({ title: '親' }, [
      { title: '既存の子' },
    ])
    await completeTask(children[0].id)
    const added = await addChildTasks(parent.id, [
      { title: '再分割1', origin: 'ai_split' },
      { title: '再分割2', origin: 'ai_split' },
    ])
    expect(added.map((c) => c.sortOrder)).toEqual([1, 2])
    const tasks = await listTasks()
    const existing = tasks.find((t) => t.id === children[0].id)
    expect(existing?.completedAt).not.toBeNull()
    expect(tasks.filter((t) => t.parentId === parent.id)).toHaveLength(3)
  })

  test('2階層まで: 子の下には子を追加できない', async () => {
    const { children } = await createTaskWithChildren({ title: '親' }, [
      { title: '子' },
    ])
    await expectDataError(
      addChildTasks(children[0].id, [{ title: '孫' }]),
      'hierarchy',
    )
  })

  test('どれか1件でも不正なら、親も子も登録しない（トランザクション）', async () => {
    await expectDataError(
      createTaskWithChildren({ title: '親' }, [
        { title: '正しい子' },
        { title: 'x'.repeat(101) },
      ]),
      'invalid',
    )
    expect(await listAllTasksIncludingDeleted()).toHaveLength(0)
  })

  test('再接続（再読み込み）後も保存内容を復元できる', async () => {
    const created = await createTask({ title: '再読み込みのテスト' })
    await closeDb() // ページを閉じたのと同じ状態にする（同じ IndexedDB は残る）
    const tasks = await listTasks()
    expect(tasks.map((t) => t.id)).toEqual([created.id])
    expect(tasks[0].title).toBe('再読み込みのテスト')
  })
})

describe('入力の検証', () => {
  test('タイトルは前後の空白を除いて1〜100文字', async () => {
    await expectDataError(createTask({ title: '   ' }), 'invalid')
    await expectDataError(createTask({ title: 'あ'.repeat(101) }), 'invalid')
    const ok = await createTask({ title: `  ${'あ'.repeat(100)}  ` })
    expect(ok.title).toBe('あ'.repeat(100))
  })

  test('説明は最大500文字', async () => {
    await expectDataError(
      createTask({ title: 't', description: 'x'.repeat(501) }),
      'invalid',
    )
    const ok = await createTask({ title: 't', description: 'x'.repeat(500) })
    expect(ok.description).toHaveLength(500)
  })

  test('存在しない日付・形式の違う日付はエラー', async () => {
    await expectDataError(
      createTask({ title: 't', deadlineDate: '2026-02-30' }),
      'invalid',
    )
    await expectDataError(
      createTask({ title: 't', scheduledStartDate: '2026/12/02' }),
      'invalid',
    )
  })
})

describe('予定と締切', () => {
  test('単一日の予定は開始日と終了日に同じ日を保存する', async () => {
    const startOnly = await createTask({
      title: 't',
      scheduledStartDate: '2026-12-02',
    })
    expect(startOnly.scheduledStartDate).toBe('2026-12-02')
    expect(startOnly.scheduledEndDate).toBe('2026-12-02')
    const endOnly = await createTask({
      title: 't',
      scheduledEndDate: '2026-12-03',
    })
    expect(endOnly.scheduledStartDate).toBe('2026-12-03')
    expect(endOnly.scheduledEndDate).toBe('2026-12-03')
  })

  test('期間の予定・予定なし（両方 null）を扱える', async () => {
    const range = await createTask({
      title: 't',
      scheduledStartDate: '2026-11-30',
      scheduledEndDate: '2026-12-02',
    })
    expect([range.scheduledStartDate, range.scheduledEndDate]).toEqual([
      '2026-11-30',
      '2026-12-02',
    ])
    const none = await createTask({ title: 't', scheduledStartDate: '' })
    expect([none.scheduledStartDate, none.scheduledEndDate]).toEqual([
      null,
      null,
    ])
  })

  test('開始日が終了日より後ならエラー', async () => {
    await expectDataError(
      createTask({
        title: 't',
        scheduledStartDate: '2026-12-03',
        scheduledEndDate: '2026-12-02',
      }),
      'invalid',
    )
  })

  test('締切と予定は別々に保存・変更できる', async () => {
    const created = await createTask({
      title: 't',
      deadlineDate: '2026-12-11',
    })
    expect(created.scheduledStartDate).toBeNull()
    const scheduled = await updateTask(created.id, {
      scheduledStartDate: '2026-12-05',
      scheduledEndDate: '2026-12-06',
    })
    expect(scheduled.deadlineDate).toBe('2026-12-11')
    const cleared = await updateTask(created.id, {
      scheduledStartDate: null,
      scheduledEndDate: null,
      deadlineDate: null,
    })
    expect(cleared.scheduledStartDate).toBeNull()
    expect(cleared.scheduledEndDate).toBeNull()
    expect(cleared.deadlineDate).toBeNull()
  })
})

describe('編集', () => {
  test('タイトルを編集でき、更新日時が変わる', async () => {
    const created = await createTask(
      { title: '前の名前' },
      { now: at('2026-12-01T00:00:00Z') },
    )
    const updated = await updateTask(
      created.id,
      { title: '  新しい名前 ' },
      { now: at('2026-12-02T00:00:00Z') },
    )
    expect(updated.title).toBe('新しい名前')
    expect(updated.createdAt).toBe('2026-12-01T00:00:00.000Z')
    expect(updated.updatedAt).toBe('2026-12-02T00:00:00.000Z')
  })

  test('存在しない・削除済みのタスクは編集できない', async () => {
    await expectDataError(updateTask('missing', { title: 'x' }), 'not_found')
    const created = await createTask({ title: 't' })
    await softDeleteTask(created.id)
    await expectDataError(updateTask(created.id, { title: 'x' }), 'deleted')
  })
})

describe('完了と再開', () => {
  test('完了・再開・再完了を記録し、同じ操作は二重に記録しない', async () => {
    const created = await createTask({ title: 't' })
    const first = await completeTask(created.id, {
      now: at('2026-12-02T01:00:00Z'),
    })
    expect(first).toMatchObject({ changed: true, isFirstCompletion: true })
    expect(first.task.completedAt).toBe('2026-12-02T01:00:00.000Z')

    const again = await completeTask(created.id)
    expect(again.changed).toBe(false)

    const reopened = await reopenTask(created.id)
    expect(reopened.changed).toBe(true)
    expect(reopened.task.completedAt).toBeNull()
    expect((await reopenTask(created.id)).changed).toBe(false)

    const second = await completeTask(created.id)
    expect(second).toMatchObject({ changed: true, isFirstCompletion: false })

    const types = (await listTaskActivities())
      .sort((a, b) => (a.occurredAt < b.occurredAt ? -1 : 1))
      .map((a) => a.type)
    expect(types).toEqual(['completed', 'reopened', 'completed'])
  })

  test('親を完了すると未完了の子もすべて完了し、親の完了を取り消すと一括完了前の子の状態に戻す（以前から完了していた子の記録は維持する）', async () => {
    const t0 = at('2026-12-01T09:00:00Z')
    const t1 = at('2026-12-02T10:00:00Z')
    const t2 = at('2026-12-02T11:00:00Z')
    const { parent, children } = await createTaskWithChildren(
      { title: '親' },
      [
        { title: '事前に完了していた子' },
        { title: '未完了の子1' },
        { title: '未完了の子2' },
      ],
      { now: t0 },
    )
    // 子0 を事前に完了させておく
    await completeTask(children[0].id, { now: t0 })
    const beforeActivitiesOfChild0 = (await listTaskActivities()).filter(
      (a) => a.taskId === children[0].id,
    )
    expect(beforeActivitiesOfChild0).toHaveLength(1)

    // 親を完了すると、未完了だった子1・子2も完了になり、子0の完了日時は変わらない
    await completeTask(parent.id, { now: t1 })
    const afterParentComplete = await listTasks()
    expect(
      afterParentComplete.find((t) => t.id === parent.id)?.completedAt,
    ).toBe(t1.toISOString())
    expect(
      afterParentComplete.find((t) => t.id === children[0].id)?.completedAt,
    ).toBe(t0.toISOString())
    expect(
      afterParentComplete.find((t) => t.id === children[1].id)?.completedAt,
    ).toBe(t1.toISOString())
    expect(
      afterParentComplete.find((t) => t.id === children[2].id)?.completedAt,
    ).toBe(t1.toISOString())

    // 親の完了を取り消すと、一括完了された子1・子2だけ未完了に戻り、子0の完了日時と履歴は維持される
    await reopenTask(parent.id, { now: t2 })
    const afterParentReopen = await listTasks()
    expect(
      afterParentReopen.find((t) => t.id === parent.id)?.completedAt,
    ).toBeNull()
    expect(
      afterParentReopen.find((t) => t.id === children[0].id)?.completedAt,
    ).toBe(t0.toISOString())
    expect(
      afterParentReopen.find((t) => t.id === children[1].id)?.completedAt,
    ).toBeNull()
    expect(
      afterParentReopen.find((t) => t.id === children[2].id)?.completedAt,
    ).toBeNull()

    const afterActivitiesOfChild0 = (await listTaskActivities()).filter(
      (a) => a.taskId === children[0].id,
    )
    expect(afterActivitiesOfChild0).toEqual(beforeActivitiesOfChild0)
  })

  test('完了済みの親に属する子タスクを未完了に戻すと、親も未完了に戻る（他の完了済みの子は維持する）', async () => {
    const { parent, children } = await createTaskWithChildren({ title: '親' }, [
      { title: '子1' },
      { title: '子2' },
    ])
    await completeTask(parent.id, { now: at('2026-12-02T10:00:00Z') })
    await reopenTask(children[1].id, { now: at('2026-12-02T10:05:00Z') })
    const tasks = await listTasks()
    expect(tasks.find((t) => t.id === parent.id)?.completedAt).toBeNull()
    expect(
      tasks.find((t) => t.id === children[0].id)?.completedAt,
    ).not.toBeNull()
    expect(tasks.find((t) => t.id === children[1].id)?.completedAt).toBeNull()
  })

  test('未完了の子タスクをすべて個別に完了すると親も完了になり、親を取り消すと事前に完了していた子の記録は維持する', async () => {
    const t0 = at('2026-12-01T09:00:00Z')
    const t1 = at('2026-12-02T10:00:00Z')
    const t2 = at('2026-12-02T11:00:00Z')
    const { parent, children } = await createTaskWithChildren({ title: '親' }, [
      { title: '子1' },
      { title: '子2' },
    ])
    await completeTask(children[0].id, { now: t0 })
    expect((await getTask(parent.id))?.completedAt).toBeNull()

    await completeTask(children[1].id, { now: t1 })
    expect((await getTask(parent.id))?.completedAt).toBe(t1.toISOString())

    await reopenTask(parent.id, { now: t2 })
    expect((await getTask(parent.id))?.completedAt).toBeNull()
    expect((await getTask(children[0].id))?.completedAt).toBe(t0.toISOString())
    expect((await getTask(children[1].id))?.completedAt).toBeNull()
  })

  test('完了済みの親に未完了の子タスクを追加すると、親は未完了に戻り既存の完了済みの子の記録は維持する', async () => {
    const t0 = at('2026-12-01T09:00:00Z')
    const t1 = at('2026-12-02T10:00:00Z')
    const { parent, children } = await createTaskWithChildren(
      { title: '親' },
      [{ title: '既存の子' }],
      { now: t0 },
    )
    await completeTask(parent.id, { now: t0 })
    expect((await getTask(parent.id))?.completedAt).toBe(t0.toISOString())
    expect((await getTask(children[0].id))?.completedAt).toBe(t0.toISOString())

    const added = await addChildTasks(
      parent.id,
      [{ title: '後から追加した未完了の子' }],
      { now: t1 },
    )
    expect((await getTask(parent.id))?.completedAt).toBeNull()
    expect((await getTask(children[0].id))?.completedAt).toBe(t0.toISOString())
    expect((await getTask(added[0].id))?.completedAt).toBeNull()
  })

  test('変更前の保存データ互換: 親が完了済みで未完了の子が残っている既存データでも、既存の達成記録を消さずに残りの子を一括完了できる', async () => {
    const tOld = at('2026-12-01T09:00:00Z')
    const tNow = at('2026-12-02T10:00:00Z')
    const { parent, children } = await createTaskWithChildren(
      { title: '旧仕様の親' },
      [{ title: '旧完了の子' }, { title: '旧未完了の子' }],
      { now: tOld },
    )
    // 旧仕様（親子の完了が独立・cascadedChildIds なし）で保存された状態を再現
    const db = await getDb()
    const tx = db.transaction(['tasks'], 'readwrite')
    await tx.objectStore('tasks').put({
      ...parent,
      completedAt: tOld.toISOString(),
      updatedAt: tOld.toISOString(),
    })
    await tx.objectStore('tasks').put({
      ...children[0],
      completedAt: tOld.toISOString(),
      updatedAt: tOld.toISOString(),
    })
    await tx.done

    const result = await completeTask(parent.id, { now: tNow })
    expect(result.changed).toBe(true)
    // 親と事前に完了していた子0の過去の完了日時は消えずに維持され、未完了だった子1だけが完了になる
    expect((await getTask(parent.id))?.completedAt).toBe(tOld.toISOString())
    expect((await getTask(children[0].id))?.completedAt).toBe(
      tOld.toISOString(),
    )
    expect((await getTask(children[1].id))?.completedAt).toBe(
      tNow.toISOString(),
    )

    // 変更前に親・子とも完了済み（cascadedChildIds なし）だった親を取り消しても、子の既存達成記録は消さない
    const legacyDone = await createTaskWithChildren(
      { title: '旧仕様で全完了の親' },
      [{ title: '旧完了の子A' }],
      { now: tOld },
    )
    const tx2 = db.transaction(['tasks'], 'readwrite')
    await tx2.objectStore('tasks').put({
      ...legacyDone.parent,
      completedAt: tOld.toISOString(),
    })
    await tx2.objectStore('tasks').put({
      ...legacyDone.children[0],
      completedAt: tOld.toISOString(),
    })
    await tx2.done

    await reopenTask(legacyDone.parent.id, { now: tNow })
    expect((await getTask(legacyDone.parent.id))?.completedAt).toBeNull()
    expect((await getTask(legacyDone.children[0].id))?.completedAt).toBe(
      tOld.toISOString(),
    )
  })

  test('削除済みのタスクは完了できない', async () => {
    const created = await createTask({ title: 't' })
    await softDeleteTask(created.id)
    await expectDataError(completeTask(created.id), 'deleted')
  })

  test('端末の時計が戻っても、同じタスクの履歴は時刻順に並ぶ', async () => {
    const created = await createTask({ title: 't' })
    await completeTask(created.id, { now: at('2026-12-02T10:00:00Z') })
    const reopened = await reopenTask(created.id, {
      now: at('2026-12-02T09:00:00Z'), // 1 時間戻った時計
    })
    expect(reopened.task.updatedAt).toBe('2026-12-02T10:00:00.001Z')
    const activities = await listTaskActivities()
    const reopenedAt = activities.find((a) => a.type === 'reopened')
    expect(reopenedAt?.occurredAt).toBe('2026-12-02T10:00:00.001Z')
  })
})

describe('論理削除', () => {
  test('親を削除すると子も削除扱いになり、通常の一覧に出ない（孤立しない）', async () => {
    const { parent } = await createTaskWithChildren({ title: '親' }, [
      { title: '子1' },
      { title: '子2' },
    ])
    const other = await createTask({ title: '別のタスク' })
    const { deletedIds } = await softDeleteTask(parent.id, {
      now: at('2026-12-02T00:00:00Z'),
    })
    expect(deletedIds).toHaveLength(3)
    expect((await listTasks()).map((t) => t.id)).toEqual([other.id])
    const all = await listAllTasksIncludingDeleted()
    const family = all.filter(
      (t) => t.id === parent.id || t.parentId === parent.id,
    )
    expect(new Set(family.map((t) => t.deletedAt))).toEqual(
      new Set(['2026-12-02T00:00:00.000Z']),
    )
  })

  test('先に削除した子の削除日時は親の削除で上書きしない', async () => {
    const { parent, children } = await createTaskWithChildren({ title: '親' }, [
      { title: '子' },
    ])
    await softDeleteTask(children[0].id, { now: at('2026-12-01T00:00:00Z') })
    await softDeleteTask(parent.id, { now: at('2026-12-02T00:00:00Z') })
    const child = (await listAllTasksIncludingDeleted()).find(
      (t) => t.id === children[0].id,
    )
    expect(child?.deletedAt).toBe('2026-12-01T00:00:00.000Z')
  })

  test('削除された親には子を追加できない', async () => {
    const parent = await createTask({ title: '親' })
    await softDeleteTask(parent.id)
    await expectDataError(
      addChildTasks(parent.id, [{ title: '子' }]),
      'deleted',
    )
  })
})

describe('物理削除と完全削除', () => {
  async function seedFamilyWithHistory() {
    const { parent, children } = await createTaskWithChildren({ title: '親' }, [
      { title: '子' },
    ])
    await completeTask(children[0].id)
    await savePraiseRecord({
      taskId: children[0].id,
      taskTitleSnapshot: '子',
      parentTitleSnapshot: '親',
      tone: 'gentle',
      message: '褒め言葉',
      source: 'fallback',
    })
    return { parent, child: children[0] }
  }

  async function countAll() {
    const db = await getDb()
    return {
      tasks: await db.count('tasks'),
      taskActivities: await db.count('taskActivities'),
      praiseRecords: await db.count('praiseRecords'),
    }
  }

  test(`保持期間（${DELETED_DATA_RETENTION_DAYS}日）を過ぎた削除済みデータは、関連履歴・褒め記録ごと物理削除する`, async () => {
    const { parent } = await seedFamilyWithHistory()
    const kept = await createTask({ title: '残すタスク' })
    await softDeleteTask(parent.id, { now: at('2026-09-01T00:00:00Z') })

    // 保持期間内なら消さない
    const early = await purgeExpiredDeletedData({
      now: at('2026-10-01T00:00:00Z'),
    })
    expect(early.tasks).toBe(0)

    const result = await purgeExpiredDeletedData({
      now: at('2026-12-02T00:00:00Z'), // 92 日後
    })
    expect(result).toMatchObject({
      tasks: 2,
      taskActivities: 2,
      praiseRecords: 1,
    })
    expect(await countAll()).toEqual({
      tasks: 1,
      taskActivities: 0,
      praiseRecords: 0,
    })
    expect((await listTasks()).map((t) => t.id)).toEqual([kept.id])
  })

  test('完全削除は保持期間を待たずに、子・履歴・褒め記録まで消す', async () => {
    const { parent } = await seedFamilyWithHistory()
    const removed = await hardDeleteTask(parent.id)
    expect(removed).toEqual({ tasks: 2, taskActivities: 2, praiseRecords: 1 })
    expect(await countAll()).toEqual({
      tasks: 0,
      taskActivities: 0,
      praiseRecords: 0,
    })
  })

  test('論理削除済みをすべて今すぐ完全削除できる（削除していないものは残す）', async () => {
    const { parent } = await seedFamilyWithHistory()
    const kept = await createTask({ title: '残すタスク' })
    await softDeleteTask(parent.id)
    await purgeAllDeletedDataNow()
    expect((await listAllTasksIncludingDeleted()).map((t) => t.id)).toEqual([
      kept.id,
    ])
  })

  test('削除日時が「未来」でも（時計が戻った端末）、今すぐの完全削除ですべて消える', async () => {
    const { parent } = await seedFamilyWithHistory()
    const event = await createCalendarEvent({
      title: 'アルバイト',
      startDate: '2026-12-10',
    })
    // 時計が進んでいた間に削除し、その後に時計が正しく戻った状態
    const future = at('2099-01-01T00:00:00Z')
    await softDeleteTask(parent.id, { now: future })
    await softDeleteCalendarEvent(event.id, { now: future })
    const result = await purgeAllDeletedDataNow()
    expect(result).toEqual({
      tasks: 2,
      taskActivities: 2,
      praiseRecords: 1,
      calendarEvents: 1,
    })
    expect(await countAll()).toEqual({
      tasks: 0,
      taskActivities: 0,
      praiseRecords: 0,
    })
    const db = await getDb()
    expect(await db.count('calendarEvents')).toBe(0)
  })

  test('期限切れの私的な予定も物理削除する', async () => {
    const event = await createCalendarEvent({
      title: 'アルバイト',
      startDate: '2026-09-01',
    })
    const kept = await createCalendarEvent({
      title: '残す予定',
      startDate: '2026-12-10',
    })
    await softDeleteCalendarEvent(event.id, {
      now: at('2026-09-01T00:00:00Z'),
    })
    const result = await purgeExpiredDeletedData({
      now: at('2026-12-02T00:00:00Z'),
    })
    expect(result.calendarEvents).toBe(1)
    expect((await listCalendarEvents()).map((e) => e.id)).toEqual([kept.id])
  })
})

describe('変更の通知', () => {
  test('書き込みが確定したら通知し、何も変わらない操作では通知しない', async () => {
    let count = 0
    const stop = onDataChanged(() => {
      count += 1
    })
    try {
      const created = await createTask({ title: 't' })
      expect(count).toBe(1)
      await completeTask(created.id)
      expect(count).toBe(2)
      await completeTask(created.id) // すでに完了済み
      expect(count).toBe(2)
    } finally {
      stop()
    }
  })
})
