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
import { generatePraiseForCompletedTask } from '../src/lib/praiseService'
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

  test('完了の取り消し → 再完了では生成せず、記録も重複しない', async () => {
    const task = await createTask({ title: 't' })
    const api = fakeFetch(okPraise)
    await completeTask(task.id)
    expect(
      await generatePraiseForCompletedTask({
        taskId: task.id,
        api: { fetch: api.fetch },
      }),
    ).not.toBeNull()

    await reopenTask(task.id)
    await completeTask(task.id)
    expect(
      await generatePraiseForCompletedTask({
        taskId: task.id,
        api: { fetch: api.fetch },
      }),
    ).toBeNull()
    expect(api.calls).toHaveLength(1) // 再完了では API も呼ばない
    expect(await listPraiseRecords()).toHaveLength(1)
  })

  test('初回完了で褒めなかったタスクは、再完了でも褒めない（初回完了時のみ）', async () => {
    const task = await createTask({ title: 't' })
    await completeTask(task.id)
    await reopenTask(task.id)
    await completeTask(task.id)
    const api = fakeFetch(okPraise)
    expect(
      await generatePraiseForCompletedTask({
        taskId: task.id,
        api: { fetch: api.fetch },
      }),
    ).toBeNull()
    expect(api.calls).toHaveLength(0)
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
