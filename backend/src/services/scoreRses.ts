import {
  RSES_ITEM_SCORE_MAX,
  RSES_ITEM_SCORE_MIN,
  type RsesAnswer,
  type RsesInput,
  type RsesOutput,
} from '../schemas'

// 逆転項目の設問番号 (1始まり)
// RSESの #2, #5, #6, #8, #9
export const RSES_REVERSED_ITEM_NUMBERS: readonly number[] = [2, 5, 6, 8, 9]

// 同意の度合い (1~4)
// 逆転項目では5から引いて得点にする
const AGREEMENT_LEVEL: Record<RsesAnswer, number> = {
  strongly_disagree: 1,
  disagree: 2,
  agree: 3,
  strongly_agree: 4,
}

// 10項目の総和を求めて，回答を採点する (範囲は10~40点で，高得点なほど自尊感情が高い)
export function scoreRses({ answers }: RsesInput): RsesOutput {
  const itemScores = answers.map((answer, index) => {
    const level = AGREEMENT_LEVEL[answer]
    const isReversed = RSES_REVERSED_ITEM_NUMBERS.includes(index + 1)
    return isReversed
      ? RSES_ITEM_SCORE_MAX + RSES_ITEM_SCORE_MIN - level
      : level
  })
  const totalScore = itemScores.reduce((sum, score) => sum + score, 0)
  return { itemScores, totalScore }
}
