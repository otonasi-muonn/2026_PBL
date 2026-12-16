/** ローカル日付（端末のタイムゾーンでの日付）。形式は 'YYYY-MM-DD' */
export type LocalDate = string

/** 日時。UTC の ISO 8601 形式（Date#toISOString() の値） */
export type IsoDateTime = string

/** タスクの作られ方。自分で登録したか、AI 分割の候補から確定したか */
export type TaskOrigin = 'manual' | 'ai_split'

/** 優先度。ユーザーが設定できるのは最優先（highest）と最低（lowest）で、それ以外は通常（normal） */
export type TaskPriority = 'highest' | 'normal' | 'lowest'

/**
 * タスク。親と子は同じ型で、parentId で関連づける（2 階層まで）。
 * 進捗率・期限切れなどの導出値は保存しない。
 */
export interface Task {
  id: string
  /** 親タスクの id。null なら親（最上位）のタスク */
  parentId: string | null
  /** 前後の空白を除いて 1〜100 文字 */
  title: string
  /** 前後の空白を除いて 0〜500 文字 */
  description: string
  /** 実施予定の開始日。予定が無いときは開始日・終了日とも null */
  scheduledStartDate: LocalDate | null
  /** 実施予定の終了日。単一日の予定なら開始日と同じ日 */
  scheduledEndDate: LocalDate | null
  /** 締切（実施予定とは別に管理する） */
  deadlineDate: LocalDate | null
  /** 優先度。最優先・最低は全体で1件ずつ（lib/taskRepository.ts の setTaskPriority() で保つ）。
   * 機能追加前に保存されたタスクには無いので、その場合は通常として扱う */
  priority?: TaskPriority
  /** 完了日時。null なら未完了 */
  completedAt: IsoDateTime | null
  /**
   * 親タスクの一括完了によって同時に完了へ変更した子タスクの id 一覧。
   * 親の完了を取り消したとき、以前から完了していた子タスクは維持し、この一覧の子だけを未完了に戻す。
   */
  cascadedChildIds?: string[]
  /** 論理削除の日時。null なら有効 */
  deletedAt: IsoDateTime | null
  origin: TaskOrigin
  /** 並び順。親どうし、同じ親の子どうしで比べる */
  sortOrder: number
  createdAt: IsoDateTime
  updatedAt: IsoDateTime
}

/** 研究に必要な最小限の行動履歴（完了と再開だけを記録する） */
export type TaskActivityType = 'completed' | 'reopened'

export interface TaskActivity {
  id: string
  taskId: string
  type: TaskActivityType
  occurredAt: IsoDateTime
}
