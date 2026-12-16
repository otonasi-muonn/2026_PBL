import type { IsoDateTime } from './task'

/** RSES-J の回答の選択肢 */

export type RsesAnswerValue =
  'strongly_disagree' | 'disagree' | 'agree' | 'strongly_agree'

/** アプリの動作モード (開発データの分析時における除外用) */
export type RsesAppMode = 'production' | 'development'

/** RSES-J の送信内容（採点APIの入力) */
export interface RsesSubmission {
  /** `answers[i]` が設問 `i+1` の回答 */
  answers: RsesAnswerValue[]
  /** 回答1回ごとのID (再送しても同じ回答が重複して保存されないように) */
  responseId: string
  participantId: string
  /** 「回答を完了する」を押した日時 (UTC ISO 8601) */
  answeredAt: IsoDateTime
  utcOffsetMinutes: number
  appMode: RsesAppMode
}

/** RSES-J の採点結果 */
export interface RsesScoreResultData {
  itemScores: number[]
  totalScore: number
}
