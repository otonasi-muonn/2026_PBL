import { describe, expect, test } from 'bun:test'
import './setup'
import type { FetchFunction } from '../src/lib/api'
import {
  parseSplitResponse,
  requestPraiseMessage,
  requestTaskSplit,
} from '../src/lib/api'

function fakeFetch(respond: () => Response | Promise<Response>) {
  const calls: { url: string; body: unknown }[] = []
  const fetch: FetchFunction = async (url, init) => {
    calls.push({ url, body: JSON.parse(String(init.body)) })
    return respond()
  }
  return { fetch, calls }
}

const subtask = (title: string, description = '') => ({ title, description })

describe('parseSplitResponse', () => {
  test('2〜5件のサブタスクを受け付け、前後の空白を除く', () => {
    expect(
      parseSplitResponse({
        subtasks: [subtask(' 構成を書く ', ' 下書き '), subtask('スライド')],
      }),
    ).toEqual([subtask('構成を書く', '下書き'), subtask('スライド')])
  })

  test('説明が無いサブタスクは空文字にする', () => {
    expect(
      parseSplitResponse({ subtasks: [{ title: 'a' }, { title: 'b' }] }),
    ).toEqual([subtask('a'), subtask('b')])
  })

  test.each([
    ['1件', { subtasks: [subtask('a')] }],
    [
      '6件',
      { subtasks: Array.from({ length: 6 }, (_, i) => subtask(`t${i}`)) },
    ],
    ['空のタイトル', { subtasks: [subtask('a'), subtask('  ')] }],
    [
      '101文字のタイトル',
      { subtasks: [subtask('a'), subtask('x'.repeat(101))] },
    ],
    [
      '501文字の説明',
      { subtasks: [subtask('a'), subtask('b', 'x'.repeat(501))] },
    ],
    ['配列でない', { subtasks: 'a' }],
    ['null', null],
    [
      '数値の説明',
      { subtasks: [{ title: 'a', description: 42 }, subtask('b')] },
    ],
    [
      'null の説明',
      { subtasks: [{ title: 'a', description: null }, subtask('b')] },
    ],
    [
      'オブジェクトの説明',
      { subtasks: [{ title: 'a', description: {} }, subtask('b')] },
    ],
  ])('仕様に合わない応答（%s）は null', (_, data) => {
    expect(parseSplitResponse(data)).toBeNull()
  })
})

describe('requestTaskSplit', () => {
  test('タイトル（と空でない説明）だけを送り、候補を返す', async () => {
    const api = fakeFetch(() =>
      Response.json({ subtasks: [subtask('a'), subtask('b')] }),
    )
    const result = await requestTaskSplit(
      { title: ' 発表の準備 ', description: '  ' },
      { fetch: api.fetch },
    )
    expect(result).toEqual({ ok: true, subtasks: [subtask('a'), subtask('b')] })
    expect(api.calls).toEqual([
      { url: '/api/tasks/split', body: { title: '発表の準備' } },
    ])
  })

  test.each([502, 201, 202])(
    '200 以外（%i）は http_error（形の合う JSON でも受け付けない）',
    async (status) => {
      const api = fakeFetch(() =>
        Response.json({ subtasks: [subtask('a'), subtask('b')] }, { status }),
      )
      expect(
        await requestTaskSplit({ title: 't' }, { fetch: api.fetch }),
      ).toEqual({ ok: false, reason: 'http_error' })
    },
  )

  test('形式が違う応答・壊れた JSON は invalid_response', async () => {
    const wrong = fakeFetch(() => Response.json({ subtasks: [subtask('a')] }))
    expect(
      await requestTaskSplit({ title: 't' }, { fetch: wrong.fetch }),
    ).toEqual({ ok: false, reason: 'invalid_response' })
    const broken = fakeFetch(() => new Response('{', { status: 200 }))
    expect(
      await requestTaskSplit({ title: 't' }, { fetch: broken.fetch }),
    ).toEqual({ ok: false, reason: 'invalid_response' })
  })

  test('タイムアウトと通信エラーを区別する', async () => {
    const timeout: FetchFunction = async () => {
      throw new DOMException('timeout', 'TimeoutError')
    }
    expect(await requestTaskSplit({ title: 't' }, { fetch: timeout })).toEqual({
      ok: false,
      reason: 'timeout',
    })
    const offline: FetchFunction = async () => {
      throw new TypeError('Failed to fetch')
    }
    expect(await requestTaskSplit({ title: 't' }, { fetch: offline })).toEqual({
      ok: false,
      reason: 'network_error',
    })
  })
})

describe('requestPraiseMessage', () => {
  test('親タスク名は指定したときだけ送る', async () => {
    const api = fakeFetch(() => Response.json({ message: 'よく頑張りました' }))
    await requestPraiseMessage(
      { taskTitle: '子', parentTitle: null },
      { fetch: api.fetch },
    )
    await requestPraiseMessage(
      { taskTitle: '子', parentTitle: '親', tone: 'polite' },
      { fetch: api.fetch },
    )
    expect(api.calls.map((c) => c.body)).toEqual([
      { taskTitle: '子', tone: 'gentle' },
      { taskTitle: '子', parentTitle: '親', tone: 'polite' },
    ])
  })

  test('成功したら API の褒め言葉を返す', async () => {
    const api = fakeFetch(() =>
      Response.json({ message: ' よく頑張りました ' }),
    )
    expect(
      await requestPraiseMessage({ taskTitle: 't' }, { fetch: api.fetch }),
    ).toEqual({ message: 'よく頑張りました', source: 'api' })
  })

  test('200 以外（201）の応答は使わず、固定リストの褒め言葉にする', async () => {
    const api = fakeFetch(() =>
      Response.json({ message: 'よく頑張りました' }, { status: 201 }),
    )
    const result = await requestPraiseMessage(
      { taskTitle: 't' },
      { fetch: api.fetch, random: () => 0 },
    )
    expect(result.source).toBe('fallback')
  })
})
