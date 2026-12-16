import { beforeEach, describe, expect, test } from 'bun:test'
import { at, resetDatabase } from './setup'
import type { FetchFunction } from '../src/lib/api'
import { FALLBACK_PRAISE_MESSAGES } from '../src/lib/api'
import { DataOperationError } from '../src/lib/dataErrors'
import {
  listPraiseRecords,
  ratePraiseRecord,
  savePraiseRecord,
} from '../src/lib/praiseRepository'
import {
  generatePraiseForCompletedTask,
  PRAISE_REGENERATE_COOLDOWN_MS,
} from '../src/lib/praiseService'
import { getPraiseTone, setPraiseTone } from '../src/lib/praiseTone'
import {
  completeTask,
  createTask,
  createTaskWithChildren,
  hardDeleteTask,
  listTasks,
  reopenTask,
} from '../src/lib/taskRepository'

beforeEach(resetDatabase)

/** 呼び出された内容を記録し、決まった応答を返す fetch */
function fakeFetch(respond: () => Response | Promise<Response>) {
  const calls: { url: string; body: unknown }[] = []
  const fetch: FetchFunction = async (url, init) => {
    calls.push({ url, body: JSON.parse(String(init.body)) })
    return respond()
  }
  return { fetch, calls }
}

const okPraise = () =>
  Response.json({ message: '構成を書き出せましたね。最初の一歩です。' })

describe('褒め記録の保存', () => {
  test('同じタスクの褒め記録は1件まで（2回目は既存の記録を返す）', async () => {
    const task = await createTask({ title: 't' })
    const input = {
      taskId: task.id,
      taskTitleSnapshot: 't',
      parentTitleSnapshot: null,
      tone: 'gentle' as const,
      message: 'よく頑張りました',
      source: 'api' as const,
    }
    const first = await savePraiseRecord(input)
    const second = await savePraiseRecord({ ...input, message: '別の言葉' })
    expect(first.created).toBe(true)
    expect(second.created).toBe(false)
    expect(second.record.id).toBe(first.record.id)
    expect(await listPraiseRecords()).toHaveLength(1)
  })

  test('褒め言葉への評価を保存・変更・取り消しできる', async () => {
    const task = await createTask({ title: 't' })
    const { record } = await savePraiseRecord({
      taskId: task.id,
      taskTitleSnapshot: 't',
      parentTitleSnapshot: null,
      tone: 'gentle',
      message: 'よく頑張りました',
      source: 'api',
    })
    const rated = await ratePraiseRecord(record.id, 'good', {
      now: at('2026-12-02T00:00:00Z'),
    })
    expect(rated).toMatchObject({
      rating: 'good',
      ratedAt: '2026-12-02T00:00:00.000Z',
    })
    expect((await ratePraiseRecord(record.id, 'bad')).rating).toBe('bad')
    expect(await ratePraiseRecord(record.id, null)).toMatchObject({
      rating: null,
      ratedAt: null,
    })
  })

  test('存在しないタスクの褒め記録は保存しない', async () => {
    try {
      await savePraiseRecord({
        taskId: 'missing',
        taskTitleSnapshot: 't',
        parentTitleSnapshot: null,
        tone: 'gentle',
        message: 'm',
        source: 'api',
      })
      throw new Error('保存できてしまった')
    } catch (error) {
      expect(error).toBeInstanceOf(DataOperationError)
    }
  })
})

describe('褒め言葉の生成（generatePraiseForCompletedTask）', () => {
  test('初回完了で生成し、生成時点のタスク名と親タスク名を残す', async () => {
    const { parent, children } = await createTaskWithChildren(
      { title: '中間発表のスライドを作る' },
      [{ title: '構成を書き出す' }],
    )
    await completeTask(children[0].id)
    const api = fakeFetch(okPraise)
    const record = await generatePraiseForCompletedTask({
      taskId: children[0].id,
      parentTitle: parent.title,
      api: { fetch: api.fetch },
    })
    expect(record).toMatchObject({
      taskId: children[0].id,
      taskTitleSnapshot: '構成を書き出す',
      parentTitleSnapshot: '中間発表のスライドを作る',
      tone: 'gentle',
      source: 'api',
      rating: null,
    })
    expect(api.calls).toEqual([
      {
        url: '/api/praise',
        body: {
          taskTitle: '構成を書き出す',
          parentTitle: '中間発表のスライドを作る',
          tone: 'gentle',
        },
      },
    ])
  })

  test('直後の完了取り消し → 再完了（連打）では生成せず、記録も重複しない', async () => {
    const task = await createTask({ title: 't' })
    const api = fakeFetch(okPraise)
    const t0 = at('2026-12-02T00:00:00Z')
    await completeTask(task.id, { now: t0 })
    expect(
      await generatePraiseForCompletedTask({
        taskId: task.id,
        api: { fetch: api.fetch },
        now: t0,
      }),
    ).not.toBeNull()

    const t1 = new Date(t0.getTime() + 5_000)
    await reopenTask(task.id, { now: t1 })
    await completeTask(task.id, { now: t1 })
    expect(
      await generatePraiseForCompletedTask({
        taskId: task.id,
        api: { fetch: api.fetch },
        now: t1,
      }),
    ).toBeNull()
    expect(api.calls).toHaveLength(1) // クールダウン内の再完了では API も呼ばない
    expect(await listPraiseRecords()).toHaveLength(1)
  })

  test('初回完了で褒めなかったタスクを取り消して再完了したときは褒め言葉を生成できる', async () => {
    const task = await createTask({ title: 't' })
    await completeTask(task.id)
    await reopenTask(task.id)
    await completeTask(task.id)
    const api = fakeFetch(okPraise)
    const record = await generatePraiseForCompletedTask({
      taskId: task.id,
      api: { fetch: api.fetch },
    })
    expect(record).not.toBeNull()
    expect(api.calls).toHaveLength(1)
    expect(await listPraiseRecords()).toHaveLength(1)
  })

  test('未評価のまま取り消した後、クールダウン経過後に再完了したら新しいIDで再生成し、古いIDへの評価は受け付けない', async () => {
    const task = await createTask({ title: 'レポート提出' })
    const t0 = at('2026-12-02T00:00:00Z')
    await completeTask(task.id, { now: t0 })
    const firstApi = fakeFetch(() =>
      Response.json({ message: '1回目の褒め言葉' }),
    )
    const first = await generatePraiseForCompletedTask({
      taskId: task.id,
      api: { fetch: firstApi.fetch },
      now: t0,
    })
    expect(first?.message).toBe('1回目の褒め言葉')
    expect(first?.rating).toBeNull()

    const tReopen = new Date(t0.getTime() + 3_000)
    await reopenTask(task.id, { now: tReopen })

    const tLater = new Date(
      t0.getTime() + PRAISE_REGENERATE_COOLDOWN_MS + 1_000,
    )
    await setPraiseTone('energetic', { now: tLater })
    await completeTask(task.id, { now: tLater })
    const secondApi = fakeFetch(() =>
      Response.json({ message: '再生成の褒め言葉！' }),
    )
    const regenerated = await generatePraiseForCompletedTask({
      taskId: task.id,
      api: { fetch: secondApi.fetch },
      now: tLater,
    })
    expect(regenerated).not.toBeNull()
    expect(regenerated!.id).not.toBe(first!.id)
    expect(regenerated).toMatchObject({
      taskId: task.id,
      tone: 'energetic',
      message: '再生成の褒め言葉！',
      rating: null,
      ratedAt: null,
    })
    expect(await listPraiseRecords()).toHaveLength(1)

    // 置き換えられた古いメッセージIDに対する評価操作は新しいメッセージへ誤登録されない
    await expect(
      ratePraiseRecord(first!.id, 'bad', { now: tLater }),
    ).rejects.toMatchObject({ code: 'not_found' })
    const stored = await listPraiseRecords()
    expect(stored[0]?.id).toBe(regenerated!.id)
    expect(stored[0]?.rating).toBeNull()
  })

  test('すでに評価済みの褒め言葉があるタスクは、クールダウン経過後に再完了しても上書きせず評価を保持する', async () => {
    const task = await createTask({ title: '評価済みタスク' })
    const t0 = at('2026-12-02T00:00:00Z')
    await completeTask(task.id, { now: t0 })
    const firstApi = fakeFetch(() =>
      Response.json({ message: '評価された褒め言葉' }),
    )
    const first = await generatePraiseForCompletedTask({
      taskId: task.id,
      api: { fetch: firstApi.fetch },
      now: t0,
    })
    await ratePraiseRecord(first!.id, 'good', { now: t0 })

    const tLater = new Date(
      t0.getTime() + PRAISE_REGENERATE_COOLDOWN_MS + 5_000,
    )
    await reopenTask(task.id, { now: tLater })
    await completeTask(task.id, { now: tLater })
    const secondApi = fakeFetch(() =>
      Response.json({ message: '上書きしてはいけない褒め言葉' }),
    )
    const second = await generatePraiseForCompletedTask({
      taskId: task.id,
      api: { fetch: secondApi.fetch },
      now: tLater,
    })
    expect(second).toBeNull()
    expect(secondApi.calls).toHaveLength(0)

    const records = await listPraiseRecords()
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({
      id: first!.id,
      message: '評価された褒め言葉',
      rating: 'good',
    })
  })

  test('再生成のAPI待ち中に既存の褒め言葉が評価された場合も上書きせず評価を保持する', async () => {
    const task = await createTask({ title: '並行評価テスト' })
    const t0 = at('2026-12-02T00:00:00Z')
    await completeTask(task.id, { now: t0 })
    const first = await generatePraiseForCompletedTask({
      taskId: task.id,
      api: { fetch: () => Promise.resolve(okPraise()) },
      now: t0,
    })

    const tLater = new Date(
      t0.getTime() + PRAISE_REGENERATE_COOLDOWN_MS + 1_000,
    )
    await reopenTask(task.id, { now: tLater })
    await completeTask(task.id, { now: tLater })
    const raceFetch: FetchFunction = async () => {
      await ratePraiseRecord(first!.id, 'good', { now: tLater })
      return Response.json({ message: '後から届いた再生成' })
    }
    expect(
      await generatePraiseForCompletedTask({
        taskId: task.id,
        api: { fetch: raceFetch },
        now: tLater,
      }),
    ).toBeNull()

    const records = await listPraiseRecords()
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({
      id: first!.id,
      rating: 'good',
    })
  })

  test('生成を待つ間に完了が取り消されたら保存しない', async () => {
    const task = await createTask({ title: 't' })
    await completeTask(task.id)
    const slowCancel: FetchFunction = async () => {
      await reopenTask(task.id)
      return okPraise()
    }
    expect(
      await generatePraiseForCompletedTask({
        taskId: task.id,
        api: { fetch: slowCancel },
      }),
    ).toBeNull()
    expect(await listPraiseRecords()).toHaveLength(0)
  })

  test('生成を待つ間に取り消し・再完了されたら、古い完了操作に対する応答は保存しない', async () => {
    const task = await createTask({ title: '途中やり直しタスク' })
    const firstCompletion = await completeTask(task.id)
    const slowRecomplete: FetchFunction = async () => {
      await reopenTask(task.id)
      await completeTask(task.id)
      return Response.json({ message: '古い完了操作への褒め言葉' })
    }
    expect(
      await generatePraiseForCompletedTask({
        taskId: task.id,
        expectedCompletedAt: firstCompletion.task.completedAt!,
        api: { fetch: slowRecomplete },
      }),
    ).toBeNull()
    expect(await listPraiseRecords()).toHaveLength(0)
  })

  test('同じタスクの生成が同時に呼ばれても API は1回だけ呼び出す', async () => {
    const task = await createTask({ title: '並行呼び出しテスト' })
    await completeTask(task.id)
    const api = fakeFetch(okPraise)
    const [first, second] = await Promise.all([
      generatePraiseForCompletedTask({
        taskId: task.id,
        api: { fetch: api.fetch },
      }),
      generatePraiseForCompletedTask({
        taskId: task.id,
        api: { fetch: api.fetch },
      }),
    ])
    expect([first !== null, second !== null].filter(Boolean)).toHaveLength(1)
    expect(api.calls).toHaveLength(1)
    expect(await listPraiseRecords()).toHaveLength(1)
  })

  test('保存した褒め言葉の口調を取得し、生成時に既定の口調として使う', async () => {
    expect(await getPraiseTone()).toBe('gentle')
    await setPraiseTone('polite')
    expect(await getPraiseTone()).toBe('polite')

    const task = await createTask({ title: '資料整理' })
    await completeTask(task.id)
    const api = fakeFetch(okPraise)
    const record = await generatePraiseForCompletedTask({
      taskId: task.id,
      api: { fetch: api.fetch },
    })
    expect(record?.tone).toBe('polite')
    expect(api.calls[0]?.body).toEqual({
      taskTitle: '資料整理',
      tone: 'polite',
    })
  })

  test('未完了のタスクでは生成しない', async () => {
    const task = await createTask({ title: 't' })
    const api = fakeFetch(okPraise)
    expect(
      await generatePraiseForCompletedTask({
        taskId: task.id,
        api: { fetch: api.fetch },
      }),
    ).toBeNull()
    expect(api.calls).toHaveLength(0)
  })

  test.each([
    ['500 エラー', () => new Response('error', { status: 500 })],
    ['壊れた JSON', () => new Response('{', { status: 200 })],
    ['空の褒め言葉', () => Response.json({ message: '  ' })],
    [
      '200文字を超える褒め言葉',
      () => Response.json({ message: 'あ'.repeat(201) }),
    ],
  ])(
    'API の失敗（%s）では固定リストの褒め言葉を保存し、完了は失われない',
    async (_, respond) => {
      const task = await createTask({ title: 't' })
      await completeTask(task.id)
      const api = fakeFetch(respond)
      const record = await generatePraiseForCompletedTask({
        taskId: task.id,
        api: { fetch: api.fetch, random: () => 0 },
      })
      expect(record?.source).toBe('fallback')
      expect(record?.message).toBe(FALLBACK_PRAISE_MESSAGES[0])
      const [saved] = await listTasks()
      expect(saved.completedAt).not.toBeNull()
    },
  )

  test('タイムアウト・通信エラーでもフォールバックし、完了は失われない', async () => {
    const task = await createTask({ title: 't' })
    await completeTask(task.id)
    const timeout: FetchFunction = async () => {
      throw new DOMException('timeout', 'TimeoutError')
    }
    const record = await generatePraiseForCompletedTask({
      taskId: task.id,
      api: { fetch: timeout },
    })
    expect(record?.source).toBe('fallback')
    expect(FALLBACK_PRAISE_MESSAGES).toContain(record?.message ?? '')
    expect((await listTasks())[0].completedAt).not.toBeNull()
  })

  test('生成を待つ間にタスクが完全削除されたら記録しない', async () => {
    const task = await createTask({ title: 't' })
    await completeTask(task.id)
    const slow: FetchFunction = async () => {
      await hardDeleteTask(task.id)
      return okPraise()
    }
    expect(
      await generatePraiseForCompletedTask({
        taskId: task.id,
        api: { fetch: slow },
      }),
    ).toBeNull()
    expect(await listPraiseRecords()).toHaveLength(0)
  })
})
