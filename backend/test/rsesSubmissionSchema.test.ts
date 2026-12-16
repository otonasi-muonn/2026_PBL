import { describe, expect, test } from 'bun:test'
import {
  gasWriteResponseSchema,
  rsesSubmissionInputSchema,
  type RsesAnswer,
} from '../src/schemas'

const validInput = {
  answers: Array<RsesAnswer>(10).fill('agree'),
  responseId: '0b9c2f1e-7a4d-4c3e-9f1a-2b3c4d5e6f70',
  participantId: '5f3a8d2c-1b2e-4f6a-8c9d-0e1f2a3b4c5d',
  answeredAt: '2026-12-16T11:47:31.123Z',
  utcOffsetMinutes: 540,
  appMode: 'production',
}

describe('rsesSubmissionInputSchema', () => {
  test('正しい入力は検証に通る', () => {
    expect(rsesSubmissionInputSchema.safeParse(validInput).success).toBe(true)
  })

  test('項目の値が不正なら検証に失敗する', () => {
    const invalidInputs = [
      { ...validInput, answers: validInput.answers.slice(1) },
      { ...validInput, responseId: 'not-a-uuid' },
      { ...validInput, participantId: '' },
      // タイムゾーン付き・日付だけ・日時でない文字列は許可しない (Z付きのUTCのみ)
      { ...validInput, answeredAt: '2026-12-16T20:47:31.123+09:00' },
      { ...validInput, answeredAt: '2026-12-16' },
      { ...validInput, answeredAt: 'yesterday' },
      { ...validInput, utcOffsetMinutes: 841 },
      { ...validInput, utcOffsetMinutes: -721 },
      { ...validInput, utcOffsetMinutes: 540.5 },
      { ...validInput, appMode: 'test' },
    ]

    for (const input of invalidInputs) {
      expect(rsesSubmissionInputSchema.safeParse(input).success).toBe(false)
    }
  })

  test('必須の項目が無ければ検証に失敗する', () => {
    for (const key of Object.keys(validInput)) {
      const input: Record<string, unknown> = { ...validInput }
      delete input[key]
      expect(rsesSubmissionInputSchema.safeParse(input).success).toBe(false)
    }
  })

  test('クライアントが送った得点は捨てる (得点はWorkerが計算する)', () => {
    const parsed = rsesSubmissionInputSchema.parse({
      ...validInput,
      totalScore: 40,
    })
    expect(parsed).not.toHaveProperty('totalScore')
  })
})

describe('gasWriteResponseSchema', () => {
  test('成功・重複・失敗の応答は検証に通る', () => {
    const responses = [
      { ok: true, duplicate: false },
      { ok: true, duplicate: true },
      { ok: false, error: 'unauthorized' },
    ]
    for (const response of responses) {
      expect(gasWriteResponseSchema.safeParse(response).success).toBe(true)
    }
  })

  test('仕様に合わない応答は検証に失敗する', () => {
    const responses = [
      {},
      { ok: true },
      { ok: false },
      { ok: 'true', duplicate: false },
      '<!DOCTYPE html>',
    ]
    for (const response of responses) {
      expect(gasWriteResponseSchema.safeParse(response).success).toBe(false)
    }
  })
})
