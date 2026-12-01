/** データ操作の失敗の種類 */
export type DataErrorCode =
  | 'invalid' // 入力が条件を満たさない（文字数・日付など）
  | 'not_found' // 対象が存在しない
  | 'deleted' // 削除済みの対象は操作できない
  | 'hierarchy' // 親子関係の制約（2 階層まで）に反する

/** リポジトリが投げるエラー。message は画面にそのまま表示できる日本語 */
export class DataOperationError extends Error {
  readonly code: DataErrorCode

  constructor(code: DataErrorCode, message: string) {
    super(message)
    this.name = 'DataOperationError'
    this.code = code
  }
}

/** 画面に表示するエラーメッセージを取り出す（想定外のエラーは共通の文言にする） */
export function toUserMessage(error: unknown): string {
  if (error instanceof DataOperationError) return error.message
  return 'データを保存できませんでした。もう一度お試しください。'
}
