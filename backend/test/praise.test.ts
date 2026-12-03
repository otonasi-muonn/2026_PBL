import { afterEach, describe, expect, test } from 'bun:test'
import { praiseOutputSchema } from '../src/schemas'
import { postJson } from './helpers'

afterEach(() => {
  delete process.env.MOCK_LLM_ERROR
  delete process.env.MOCK_LLM_TIMEOUT
})

describe('POST /api/praise', () => {
  test('正しい入力で 200．レスポンスが praiseOutputSchema の検証に通る', async () => {
    const res = await postJson('/api/praise', { taskTitle: 'テスト' })
    expect(res.status).toBe(200)

    const parsed = praiseOutputSchema.safeParse(await res.json())
    expect(parsed.success).toBe(true)
  })

  test('parentTitle ありでも 200', async () => {
    const res = await postJson('/api/praise', {
      taskTitle: 'テスト',
      parentTitle: '親タスク',
    })
    expect(res.status).toBe(200)

    const parsed = praiseOutputSchema.safeParse(await res.json())
    expect(parsed.success).toBe(true)
  })

  test('tone を省略すると gentle と同じ誉め言葉になる', async () => {
    const omitted = await postJson('/api/praise', { taskTitle: 'テスト' })
    const gentle = await postJson('/api/praise', {
      taskTitle: 'テスト',
      tone: 'gentle',
    })
    expect(await omitted.json()).toEqual(await gentle.json())
  })

  test('3 種類の tone で、それぞれ異なる誉め言葉が返る', async () => {
    const gentle = await postJson('/api/praise', {
      taskTitle: 'テスト',
      tone: 'gentle',
    })
    const energetic = await postJson('/api/praise', {
      taskTitle: 'テスト',
      tone: 'energetic',
    })
    const calm = await postJson('/api/praise', {
      taskTitle: 'テスト',
      tone: 'calm',
    })

    const gentleJson = await gentle.json()
    const energeticJson = await energetic.json()
    const calmJson = await calm.json()

    expect(gentleJson).not.toEqual(energeticJson)
    expect(gentleJson).not.toEqual(calmJson)
    expect(energeticJson).not.toEqual(calmJson)
  })

  test('taskTitle が空 / 101 文字 / 無い → 400 INVALID_INPUT', async () => {
    const invalidInputs = [
      { taskTitle: '' },
      { taskTitle: 'a'.repeat(101) },
      {},
    ]

    for (const payload of invalidInputs) {
      const res = await postJson('/api/praise', payload)
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({
        error: {
          code: 'INVALID_INPUT',
          message: expect.any(String),
        },
      })
    }
  })

  test('tone が不正 → 400 INVALID_INPUT', async () => {
    const res = await postJson('/api/praise', {
      taskTitle: 'テスト',
      tone: 'invalid',
    })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({
      error: {
        code: 'INVALID_INPUT',
        message: expect.any(String),
      },
    })
  })

  test('MOCK_LLM_ERROR → 502 LLM_ERROR', async () => {
    process.env.MOCK_LLM_ERROR = '1'

    const res = await postJson('/api/praise', { taskTitle: 'テスト' })
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({
      error: {
        code: 'LLM_ERROR',
        message: expect.any(String),
      },
    })
  })

  test('MOCK_LLM_TIMEOUT → 504 LLM_TIMEOUT', async () => {
    process.env.MOCK_LLM_TIMEOUT = '1'

    const res = await postJson('/api/praise', { taskTitle: 'テスト' })
    expect(res.status).toBe(504)
    expect(await res.json()).toEqual({
      error: {
        code: 'LLM_TIMEOUT',
        message: expect.any(String),
      },
    })
  })
})