import { describe, expect, test } from 'bun:test'
import app from '../src/index'
import { splitOutputSchema } from '../src/schemas'
import { createTestEnv, postJson } from './helpers'

type ErrorBody = { error: { code: string; message: string } }

describe('POST /api/tasks/split', () => {
  test('正しい入力で 200．レスポンスが splitOutputSchema の検証に通る', async () => {
    const res = await postJson('/api/tasks/split', {
      title: '卒業研究の中間発表スライドを作る',
    })
    expect(res.status).toBe(200)
    expect(splitOutputSchema.safeParse(await res.json()).success).toBe(true)
  })

  test('description ありでも 200', async () => {
    const res = await postJson('/api/tasks/split', {
      title: '卒業研究の中間発表スライドを作る',
      description: '構成を決めてから図表を作る',
    })
    expect(res.status).toBe(200)
    expect(splitOutputSchema.safeParse(await res.json()).success).toBe(true)
  })

  test('title が空 / 101 文字 / 無い → 400 INVALID_INPUT', async () => {
    const invalidTitles = [{ title: '' }, { title: 'a'.repeat(101) }, {}]

    for (const payload of invalidTitles) {
      const res = await postJson('/api/tasks/split', payload)
      expect(res.status).toBe(400)
      const body = (await res.json()) as ErrorBody
      expect(body.error).toEqual({
        code: 'INVALID_INPUT',
        message: expect.any(String),
      })
    }
  })

  test('description が 501 文字 → 400 INVALID_INPUT', async () => {
    const res = await postJson('/api/tasks/split', {
      title: '有効なタイトル',
      description: 'a'.repeat(501),
    })
    expect(res.status).toBe(400)
    const body = (await res.json()) as ErrorBody
    expect(body.error).toEqual({
      code: 'INVALID_INPUT',
      message: expect.any(String),
    })
  })

  test('JSON が壊れている → 400 INVALID_INPUT', async () => {
    const res = await app.request(
      '/api/tasks/split',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{ invalid json',
      },
      createTestEnv(),
    )
    expect(res.status).toBe(400)
    const body = (await res.json()) as ErrorBody
    expect(body.error).toEqual({
      code: 'INVALID_INPUT',
      message: expect.any(String),
    })
  })

  test('MOCK_LLM_ERROR → 502 LLM_ERROR', async () => {
    // Bindings に MOCK_LLM_ERROR が定義されている前提の例（実際のキー名に合わせて調整）
    const env = createTestEnv({ MOCK_LLM_ERROR: 'true' } as never)
    const res = await postJson(
      '/api/tasks/split',
      { title: 'エラーテスト' },
      env,
    )
    expect(res.status).toBe(502)
    const body = (await res.json()) as ErrorBody
    expect(body.error).toEqual({
      code: 'LLM_ERROR',
      message: expect.any(String),
    })
  })

  test('MOCK_LLM_TIMEOUT → 504 LLM_TIMEOUT', async () => {
    // Bindings に MOCK_LLM_TIMEOUT が定義されている前提の例（実際のキー名に合わせて調整）
    const env = createTestEnv({ MOCK_LLM_TIMEOUT: 'true' } as never)
    const res = await postJson(
      '/api/tasks/split',
      { title: 'タイムアウトテスト' },
      env,
    )
    expect(res.status).toBe(504)
    const body = (await res.json()) as ErrorBody
    expect(body.error).toEqual({
      code: 'LLM_TIMEOUT',
      message: expect.any(String),
    })
  })
})