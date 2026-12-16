/** RSES-J の回答の選択肢 */

export type RsesAnswerValue =
  'strongly_disagree' | 'disagree' | 'agree' | 'strongly_agree'

/** RSES-J の採点結果 */
export interface RsesScoreResultData {
  itemScores: number[]
  totalScore: number
}
