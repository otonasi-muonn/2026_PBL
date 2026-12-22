import { describe, expect, test } from 'bun:test'
import './setup'
import type { FetchFunction } from '../src/lib/api'
import {
  parseRsesScoreResponse,
  parseSplitResponse,
  requestPraiseMessage,
  requestRsesScore,
  requestTaskSplit,
} from '../src/lib/api'
import type {
  RsesAnswerValue,
  RsesSubmission,
} from '../src/types/questionnaire'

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

const rsesAnswers = (length = 10): RsesAnswerValue[] =>
  Array.from({ length }, () => 'agree')

const validRsesResponse = {
  itemScores: Array(10).fill(3),
  totalScore: 30,
}

const rsesSubmission = (length = 10): RsesSubmission => ({
  answers: rsesAnswers(length),
  responseId: '0b9c2f1e-7a4d-4c3e-9f1a-2b3c4d5e6f70',
  participantId: '5f3a8d2c-1b2e-4f6a-8c9d-0e1f2a3b4c5d',
  answeredAt: '2026-12-17T03:00:00.000Z',
  utcOffsetMinutes: 540,
  appMode: 'development',
})

describe('parseRsesScoreResponse', () => {
  test('10件のスコアと一致する合計を受け付ける', () => {
    expect(parseRsesScoreResponse(validRsesResponse)).toEqual(validRsesResponse)
  })

  test.each([
    ['件数の不一致（9件）', { itemScores: Array(9).fill(3), totalScore: 27 }],
    ['件数の不一致（11件）', { itemScores: Array(11).fill(3), totalScore: 33 }],
    [
      '範囲外の値（0）',
      { itemScores: [0, ...Array(9).fill(3)], totalScore: 27 },
    ],
    [
      '範囲外の値（5）',
      { itemScores: [5, ...Array(9).fill(3)], totalScore: 32 },
    ],
    ['合計の不一致', { itemScores: Array(10).fill(3), totalScore: 31 }],
    [
      '整数でない値（2.5）',
      { itemScores: [2.5, 3.5, ...Array(8).fill(3)], totalScore: 30 },
    ],
    [
      '文字列の値（"3"）',
      { itemScores: ['3', ...Array(9).fill(3)], totalScore: 30 },
    ],
    ['整数でない合計', { itemScores: Array(10).fill(3), totalScore: 30.5 }],
    ['文字列の合計', { itemScores: Array(10).fill(3), totalScore: '30' }],
    ['応答が null', null],
    ['応答が配列', [validRsesResponse]],
    ['応答が文字列', 'ok'],
    ['itemScores が欠けている', { totalScore: 30 }],
    ['totalScore が欠けている', { itemScores: Array(10).fill(3) }],
  ])('仕様に合わない応答（%s）は null', (_, data) => {
    expect(parseRsesScoreResponse(data)).toBeNull()
  })
})

describe('requestRsesScore', () => {
  test('送信情報6項目を送り、採点結果を返す', async () => {
    const api = fakeFetch(() => Response.json(validRsesResponse))
    const result = await requestRsesScore(rsesSubmission(), {
      fetch: api.fetch,
    })
    expect(result).toEqual({ ok: true, score: validRsesResponse })
    expect(api.calls).toEqual([
      {
        url: '/api/questionnaires/rses-j/score',
        body: rsesSubmission(),
      },
    ])
  })
  test.each([502, 201, 202])(
    '200 以外（%i）は http_error（形の合う JSON でも受け付けない）',
    async (status) => {
      const api = fakeFetch(() => Response.json(validRsesResponse, { status }))
      expect(
        await requestRsesScore(rsesSubmission(), { fetch: api.fetch }),
      ).toEqual({ ok: false, reason: 'http_error' })
    },
  )
  test('429 は rate_limited', async () => {
    const api = fakeFetch(() => Response.json({}, { status: 429 }))
    expect(
      await requestRsesScore(rsesSubmission(), { fetch: api.fetch }),
    ).toEqual({ ok: false, reason: 'rate_limited' })
  })
  test.each([
    [502, 'GAS_ERROR'],
    [504, 'GAS_TIMEOUT'],
  ])('%i %s は save_failed', async (status, code) => {
    const api = fakeFetch(() => Response.json({ error: { code } }, { status }))
    expect(
      await requestRsesScore(rsesSubmission(), { fetch: api.fetch }),
    ).toEqual({ ok: false, reason: 'save_failed' })
  })
  test('502 でも GAS 以外のエラーは http_error', async () => {
    const api = fakeFetch(() =>
      Response.json({ error: { code: 'OTHER' } }, { status: 502 }),
    )
    expect(
      await requestRsesScore(rsesSubmission(), { fetch: api.fetch }),
    ).toEqual({ ok: false, reason: 'http_error' })
  })
  test('形式が仕様と違う応答・壊れた JSON は invalid_response', async () => {
    const wrongShape = fakeFetch(() =>
      Response.json({ ...validRsesResponse, totalScore: 99 }),
    )
    expect(
      await requestRsesScore(rsesSubmission(), { fetch: wrongShape.fetch }),
    ).toEqual({ ok: false, reason: 'invalid_response' })
    const broken = fakeFetch(() => new Response('{', { status: 200 }))
    expect(
      await requestRsesScore(rsesSubmission(), { fetch: broken.fetch }),
    ).toEqual({ ok: false, reason: 'invalid_response' })
  })
  test('タイムアウトと通信エラーを区別する', async () => {
    const timeout: FetchFunction = async () => {
      throw new DOMException('timeout', 'TimeoutError')
    }
    expect(
      await requestRsesScore(rsesSubmission(), { fetch: timeout }),
    ).toEqual({
      ok: false,
      reason: 'timeout',
    })
    const offline: FetchFunction = async () => {
      throw new TypeError('Failed to fetch')
    }
    expect(
      await requestRsesScore(rsesSubmission(), { fetch: offline }),
    ).toEqual({
      ok: false,
      reason: 'network_error',
    })
  })
  test('回答が10件でない場合は通信せず invalid_input', async () => {
    const api = fakeFetch(() => Response.json(validRsesResponse))
    expect(
      await requestRsesScore(rsesSubmission(9), { fetch: api.fetch }),
    ).toEqual({ ok: false, reason: 'invalid_input' })
    expect(
      await requestRsesScore(rsesSubmission(11), { fetch: api.fetch }),
    ).toEqual({ ok: false, reason: 'invalid_input' })
    expect(api.calls).toEqual([])
  })
})
