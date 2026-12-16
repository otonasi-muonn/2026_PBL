import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from 'bun:test'
import app from '../src/index'
import { createTestEnv, postJson } from './helpers'

// 本番のログ (Workers Logs) に利用者の入力 (自由記述) が残らないことを確認する
// 入力に目印の文字列を入れ，どの経路でもログ (console.*) に現れないことを調べる

const MARKER = '通院の予定_秘密メモ'

let logged: string[] = []

// console.error(err) は cause も含めて記録されるため，cause までたどって文字列にする
function toLogText(value: unknown): string {
  if (value instanceof Error) {
    return [value.message, value.stack ?? '', toLogText(value.cause)].join('\n')
  }
  if (value === undefined) return ''
  return typeof value === 'string' ? value : JSON.stringify(value)
}

beforeEach(() => {
  logged = []
  for (const method of ['log', 'info', 'warn', 'error'] as const) {
    spyOn(console, method).mockImplementation((...args: unknown[]) => {
      logged.push(args.map(toLogText).join(' '))
    })
  }
})

// console と fetch の spyOn を元に戻す
afterEach(() => mock.restore())

// MEMO: logger() は起動時の console.log を保持するため，ここでは捕捉できない
// (出力はメソッド・パス・ステータス・処理時間のみで，リクエストの本文は含まない)
function expectNoMarkerInLogs() {
  for (const line of logged) {
    expect(line).not.toContain(MARKER)
  }
}

describe('ログに利用者の入力が残らない (モック)', () => {
  test.each([
    ['分割 (正常)', '/api/tasks/split', { title: MARKER, description: MARKER }],
    [
      '褒め言葉 (正常)',
      '/api/praise',
      { taskTitle: MARKER, parentTitle: MARKER },
    ],
    ['入力エラー (400)', '/api/tasks/split', { title: MARKER.repeat(20) }],
    ['サイズ超過 (413)', '/api/praise', { taskTitle: MARKER.repeat(500) }],
    [
      'RSES-J の入力エラー (400)',
      '/api/questionnaires/rses-j/score',
      { answers: [MARKER] },
    ],
  ])('%s', async (_label, path, body) => {
    await postJson(path, body)
    expectNoMarkerInLogs()
  })

  test('壊れた JSON (400)', async () => {
    await app.request(
      '/api/praise',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: `{"taskTitle": "${MARKER}"`,
      },
      createTestEnv(),
    )
    expectNoMarkerInLogs()
  })
})

describe('ログに利用者の入力が残らない (LLM 呼び出し)', () => {
  const env = createTestEnv({ USE_MOCK: 'false' })

  // LLM API (fetch) の応答を差し替える
  function mockFetch(respond: (init?: RequestInit) => Response) {
    spyOn(globalThis, 'fetch').mockImplementation((async (
      _input: unknown,
      init?: RequestInit,
    ) => respond(init)) as typeof fetch)
  }

  test.each([
    ['分割', '/api/tasks/split', { title: MARKER, description: MARKER }],
    ['褒め言葉', '/api/praise', { taskTitle: MARKER, parentTitle: MARKER }],
  ])(
    '%s: LLM API のエラー応答が入力を引用していても残らない',
    async (_label, path, body) => {
      // プロバイダによってはエラー本文にリクエストの内容を含めるため，その最悪の場合を再現する
      mockFetch(
        (init) =>
          new Response(`invalid request: ${String(init?.body)}`, {
            status: 400,
          }),
      )
      const res = await postJson(path, body, env)
      expect(res.status).toBe(502)
      // 原因を追えるよう，ステータスはログに残る
      expect(logged.join('\n')).toContain('LLM API returned 400')
      expectNoMarkerInLogs()
    },
  )

  test.each([
    [
      '分割 (件数不足)',
      '/api/tasks/split',
      { title: MARKER },
      `TITLE: ${MARKER}`,
    ],
    [
      '褒め言葉 (長すぎる)',
      '/api/praise',
      { taskTitle: MARKER },
      MARKER.repeat(30),
    ],
  ])(
    '%s: 検証に失敗した LLM の出力が残らない',
    async (_label, path, body, output) => {
      mockFetch(() =>
        Response.json({ choices: [{ message: { content: output } }] }),
      )
      const res = await postJson(path, body, env)
      expect(res.status).toBe(502)
      expectNoMarkerInLogs()
    },
  )
})
