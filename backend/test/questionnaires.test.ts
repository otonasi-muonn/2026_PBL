import { describe, expect, test } from 'bun:test'
import { rsesOutputSchema, type RsesAnswer } from '../src/schemas'
import { postJson } from './helpers'

const PATH = '/api/questionnaires/rses-j/score'

const all = (answer: RsesAnswer): RsesAnswer[] => Array(10).fill(answer)

describe('POST /api/questionnaires/rses-j/score', () => {
  test('正しい入力で 200．レスポンスが rsesOutputSchema の検証に通る', async () => {
    const res = await postJson(PATH, { answers: all('agree') })
    expect(res.status).toBe(200)

    const parsed = rsesOutputSchema.safeParse(await res.json())
    expect(parsed.success).toBe(true)
  })

  test('逆転項目を反転した得点を返す', async () => {
    const res = await postJson(PATH, { answers: all('strongly_agree') })
    expect(await res.json()).toEqual({
      itemScores: [4, 1, 4, 4, 1, 1, 4, 1, 1, 4],
      totalScore: 25,
    })
  })

  test('answers が9件 / 11件 / 選択肢以外 / 無い -> 400 INVALID_INPUT', async () => {
    const invalidInputs = [
      { answers: all('agree').slice(1) },
      { answers: [...all('agree'), 'agree'] },
      { answers: [...all('agree').slice(1), 3] },
      {},
    ]

    for (const body of invalidInputs) {
      const res = await postJson(PATH, body)
      expect(res.status).toBe(400)
      const json = (await res.json()) as { error: { code: string } }
      expect(json.error.code).toBe('INVALID_INPUT')
    }
  })

  test('/api/questionnaires 直下は 404', async () => {
    const res = await postJson('/api/questionnaires', { taskTitle: 'テスト' })
    expect(res.status).toBe(404)
  })
})
