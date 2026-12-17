import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test'
import { rsesOutputSchema, type RsesAnswer } from '../src/schemas'
import { createTestEnv, postJson } from './helpers'

const PATH = '/api/questionnaires/rses-j/score'

const all = (answer: RsesAnswer): RsesAnswer[] => Array(10).fill(answer)

const submission = (answers: RsesAnswer[] = all('agree')) => ({
  answers,
  responseId: '0b9c2f1e-7a4d-4c3e-9f1a-2b3c4d5e6f70',
  participantId: '5f3a8d2c-1b2e-4f6a-8c9d-0e1f2a3b4c5d',
  answeredAt: '2026-12-16T11:47:31.123Z',
  utcOffsetMinutes: 540,
  appMode: 'development',
})

const GAS_URL = 'https://script.google.com/macros/s/test/exec'
const GAS_SECRET = 'test-secret'
const gasEnv = createTestEnv({
  GAS_WEBAPP_URL: GAS_URL,
  GAS_SHARED_SECRET: GAS_SECRET,
})

// spyOn を元に戻す
afterEach(() => mock.restore())

// GAS (fetch) の応答を差し替え，呼び出しを記録する
function mockGas(respond: () => Response | Promise<Response>) {
  return spyOn(globalThis, 'fetch').mockImplementation((async () =>
    respond()) as unknown as typeof fetch)
}

async function expectError(res: Response, status: number, code: string) {
  expect(res.status).toBe(status)
  const json = (await res.json()) as { error: { code: string } }
  expect(json.error.code).toBe(code)
}

describe('POST /api/questionnaires/rses-j/score', () => {
  test('正しい入力で 200．レスポンスが rsesOutputSchema の検証に通る', async () => {
    const res = await postJson(PATH, submission())
    expect(res.status).toBe(200)

    const parsed = rsesOutputSchema.safeParse(await res.json())
    expect(parsed.success).toBe(true)
  })

  test('逆転項目を反転した得点を返す', async () => {
    const res = await postJson(PATH, submission(all('strongly_agree')))
    expect(await res.json()).toEqual({
      itemScores: [4, 1, 4, 4, 1, 1, 4, 1, 1, 4],
      totalScore: 25,
    })
  })

  test('answers が9件 / 11件 / 選択肢以外 / 無い -> 400 INVALID_INPUT', async () => {
    const withoutAnswers: Partial<ReturnType<typeof submission>> = submission()
    delete withoutAnswers.answers
    const invalidInputs = [
      submission(all('agree').slice(1)),
      submission([...all('agree'), 'agree']),
      { ...submission(), answers: [...all('agree').slice(1), 3] },
      withoutAnswers,
    ]

    for (const body of invalidInputs) {
      await expectError(await postJson(PATH, body), 400, 'INVALID_INPUT')
    }
  })

  test('responseId などの送信情報が無い (answers だけ) -> 400 INVALID_INPUT', async () => {
    const res = await postJson(PATH, { answers: all('agree') })
    await expectError(res, 400, 'INVALID_INPUT')
  })

  test('/api/questionnaires 直下は 404', async () => {
    const res = await postJson('/api/questionnaires', { taskTitle: 'テスト' })
    expect(res.status).toBe(404)
  })
})

describe('POST /api/questionnaires/rses-j/score (GAS への書き込み)', () => {
  test('GASが未設定なら書き込まずに 200', async () => {
    spyOn(console, 'warn').mockImplementation(() => {})
    const fetchSpy = mockGas(() => Response.json({ ok: true }))

    const res = await postJson(PATH, submission())
    expect(res.status).toBe(200)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test('採点結果を付けた記録をGASに送り，200 で採点結果を返す', async () => {
    const fetchSpy = mockGas(() =>
      Response.json({ ok: true, duplicate: false }),
    )

    const res = await postJson(PATH, submission(), gasEnv)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      itemScores: [3, 2, 3, 3, 2, 2, 3, 2, 2, 3],
      totalScore: 25,
    })

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(GAS_URL)
    expect(init.method).toBe('POST')
    expect(init.redirect).toBe('follow')
    expect(JSON.parse(String(init.body))).toEqual({
      token: GAS_SECRET,
      record: {
        schemaVersion: 1,
        kind: 'rses-j-response',
        ...submission(),
        itemScores: [3, 2, 3, 3, 2, 2, 3, 2, 2, 3],
        totalScore: 25,
      },
    })
  })

  test('仕様にないフィールドはGASに送らない', async () => {
    const fetchSpy = mockGas(() =>
      Response.json({ ok: true, duplicate: false }),
    )
    await postJson(PATH, { ...submission(), extra: 'x' }, gasEnv)

    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit]
    const body = JSON.parse(String(init.body)) as { record: object }
    expect(body.record).not.toHaveProperty('extra')
  })

  test('再送 (duplicate: true) も成功として 200', async () => {
    mockGas(() => Response.json({ ok: true, duplicate: true }))
    const res = await postJson(PATH, submission(), gasEnv)
    expect(res.status).toBe(200)
  })

  test('入力エラーのときはGASを呼ばない', async () => {
    const fetchSpy = mockGas(() => Response.json({ ok: true }))
    await postJson(PATH, submission(all('agree').slice(1)), gasEnv)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test.each([
    ['unauthorized', () => Response.json({ ok: false, error: 'unauthorized' })],
    ['busy', () => Response.json({ ok: false, error: 'busy' })],
    ['JSON でない本文', () => new Response('<html>Error</html>')],
    ['仕様外の JSON', () => Response.json({ result: 'done' })],
    ['HTTP エラー', () => new Response('', { status: 500 })],
    [
      '通信エラー',
      () => Promise.reject(new TypeError('fetch failed')) as Promise<Response>,
    ],
  ])('%s -> 502 GAS_ERROR', async (_label, respond) => {
    spyOn(console, 'error').mockImplementation(() => {})
    mockGas(respond)
    await expectError(
      await postJson(PATH, submission(), gasEnv),
      502,
      'GAS_ERROR',
    )
  })

  test('タイムアウト -> 504 GAS_TIMEOUT', async () => {
    spyOn(console, 'error').mockImplementation(() => {})
    mockGas(() => Promise.reject(new DOMException('timed out', 'TimeoutError')))
    await expectError(
      await postJson(PATH, submission(), gasEnv),
      504,
      'GAS_TIMEOUT',
    )
  })

  test('エラー時に共有シークレットがレスポンス・ログに含まれない', async () => {
    const logged: string[] = []
    spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      logged.push(args.map((a) => String(a)).join(' '))
    })
    mockGas(() => Response.json({ ok: false, error: 'unauthorized' }))

    const res = await postJson(PATH, submission(), gasEnv)
    expect(await res.text()).not.toContain(GAS_SECRET)
    expect(logged.join('\n')).toContain('GAS write failed: unauthorized')
    expect(logged.join('\n')).not.toContain(GAS_SECRET)
  })
})
