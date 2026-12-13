import { describe, expect, test } from 'bun:test'
import {
  rsesInputSchema,
  rsesOutputSchema,
  type RsesAnswer,
} from '../src/schemas'
import { scoreRses } from '../src/services/scoreRses'

const all = (answer: RsesAnswer): RsesAnswer[] => Array(10).fill(answer)

describe('rsesInputSchema', () => {
  test('10件の回答を受け付ける', () => {
    expect(rsesInputSchema.safeParse({ answers: all('agree') }).success).toBe(
      true,
    )
  })

  test('件数が足りない・選択肢以外の値は弾く', () => {
    expect(
      rsesInputSchema.safeParse({ answers: all('agree').slice(1) }).success,
    ).toBe(false)
    expect(
      rsesInputSchema.safeParse({ answers: [...all('agree').slice(1), 3] })
        .success,
    ).toBe(false)
  })
})

describe('scoreRses', () => {
  test('逆転項目 (2・5・6・8・9) は得点を反転する', () => {
    const result = scoreRses({ answers: all('strongly_agree') })
    expect(result.itemScores).toEqual([4, 1, 4, 4, 1, 1, 4, 1, 1, 4])
    expect(result.totalScore).toBe(25)
  })

  test('最も自尊感情が高い回答は40点，低い回答は10点', () => {
    const high: RsesAnswer[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) =>
      [2, 5, 6, 8, 9].includes(n) ? 'strongly_disagree' : 'strongly_agree',
    )
    const low: RsesAnswer[] = high.map((answer) =>
      answer === 'strongly_agree' ? 'strongly_disagree' : 'strongly_agree',
    )
    expect(scoreRses({ answers: high }).totalScore).toBe(40)
    expect(scoreRses({ answers: low }).totalScore).toBe(10)
  })

  test('採点結果は出力スキーマを満たす', () => {
    const result = scoreRses({ answers: all('disagree') })
    expect(rsesOutputSchema.safeParse(result).success).toBe(true)
  })
})

describe('rsesOutputSchema', () => {
  test('合計が各設問の得点と一致しなければ弾く', () => {
    const itemScores = [1, 1, 1, 1, 1, 1, 1, 1, 1, 1]
    expect(
      rsesOutputSchema.safeParse({ itemScores, totalScore: 11 }).success,
    ).toBe(false)
  })
})
