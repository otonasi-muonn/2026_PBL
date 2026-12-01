import type { PraiseRating } from '../types/praise'

/** 褒め言葉への評価の選択肢（褒め言葉の内容に対する評価で、利用者自身の能力や達成度の評価ではない） */
export const PRAISE_RATING_OPTIONS: { value: PraiseRating; label: string }[] = [
  { value: 'bad', label: '悪い' },
  { value: 'neutral', label: '普通' },
  { value: 'good', label: '良い' },
]

export const PRAISE_RATING_CAPTION =
  'あなた自身ではなく、この褒め言葉の内容についての評価です。'
