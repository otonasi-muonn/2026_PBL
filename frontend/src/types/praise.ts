import type { IsoDateTime } from './task'

/** 褒め言葉の口調（バックエンドの tone と同じ値） */
export type PraiseTone = 'gentle' | 'energetic' | 'polite'

/** 褒め言葉に対する評価（利用者自身の能力や達成度の評価ではない） */
export type PraiseRating = 'bad' | 'neutral' | 'good'

/** API で生成したか、固定リストからのフォールバックか */
export type PraiseSource = 'api' | 'fallback'

/** 褒め記録。1 つのタスクにつき 1 件まで（初回完了のときだけ作る） */
export interface PraiseRecord {
  id: string
  taskId: string
  /** 生成した時点のタスク名（後でタスク名を変えても残る） */
  taskTitleSnapshot: string
  /** 生成した時点の親タスク名。親が無ければ null */
  parentTitleSnapshot: string | null
  tone: PraiseTone
  message: string
  source: PraiseSource
  createdAt: IsoDateTime
  rating: PraiseRating | null
  ratedAt: IsoDateTime | null
}
