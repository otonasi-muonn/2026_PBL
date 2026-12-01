export type Page = 'add' | 'today' | 'week' | 'calendar' | 'me' | 'rses'

// 注意: Task は API 仕様確定前の UI 開発用暫定型です（完成版のデータ構造としては扱わない）
/**
 * @deprecated 保存するタスクの型は `types/task.ts` の Task を使う。
 * 画面をデータ基盤へ接続し終えたら削除する。
 */
export type Task = {
  id: string
  title: string
  deadline: string // '' = 未設定
  estimatedMinutes: number | null
  completed: boolean
}
