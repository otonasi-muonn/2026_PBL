import type { ErrorHandler } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { Env } from './types'

// LLM関連のエラーコード
export type LlmErrorCode = 'LLM_ERROR' | 'LLM_TIMEOUT'

// LLMが混雑・レート制限のときに返す HTTP ステータス (別モデルなら通る可能性あり)
const OVERLOADED_STATUSES: readonly number[] = [429, 503]

export class LlmError extends Error {
  readonly code: LlmErrorCode
  // LLMが返したHTTPステータス (HTTPエラー以外ではundefined)
  readonly status?: number

  constructor(
    code: LlmErrorCode,
    message: string,
    options?: ErrorOptions & { status?: number },
  ) {
    super(message, options)
    this.name = 'LlmError'
    this.code = code
    this.status = options?.status
  }

  // LLM側の混雑・レート制限による失敗か
  get isOverloaded(): boolean {
    return (
      this.status !== undefined && OVERLOADED_STATUSES.includes(this.status)
    )
  }
}

// GAS (スプレッドシートへの書き込み) 関連のエラーコード
export type GasErrorCode = 'GAS_ERROR' | 'GAS_TIMEOUT'

export class GasError extends Error {
  readonly code: GasErrorCode

  constructor(code: GasErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'GasError'
    this.code = code
  }
}

// 入力検証エラー (メッセージをそのままクライアントに返してよいもの)
export class InvalidInputError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'InvalidInputError'
  }
}

export const errorHandler: ErrorHandler<Env> = (err, c) => {
  if (err instanceof InvalidInputError) {
    return c.json(
      { error: { code: 'INVALID_INPUT', message: err.message } },
      400,
    )
  }

  // LLM関連のエラーハンドリング
  if (err instanceof LlmError) {
    console.error(err)

    switch (err.code) {
      case 'LLM_ERROR':
        return c.json(
          {
            error: {
              code: 'LLM_ERROR',
              message: 'AIの応答を処理できませんでした',
            },
          },
          502,
        )
      case 'LLM_TIMEOUT':
        return c.json(
          {
            error: {
              code: 'LLM_TIMEOUT',
              message: 'AIの応答がタイムアウトしました',
            },
          },
          504,
        )
    }
  }

  // GAS関連のエラーハンドリング
  // 回答は保存されていないため，クライアントには失敗として返し，同じ `responseId` で再送してもらう
  if (err instanceof GasError) {
    console.error(err)

    switch (err.code) {
      case 'GAS_ERROR':
        return c.json(
          {
            error: {
              code: 'GAS_ERROR',
              message: '回答を保存できませんでした',
            },
          },
          502,
        )
      case 'GAS_TIMEOUT':
        return c.json(
          {
            error: {
              code: 'GAS_TIMEOUT',
              message: '回答の保存がタイムアウトしました',
            },
          },
          504,
        )
    }
  }

  // HTTPサーバー側のエラーハンドリング
  if (err instanceof HTTPException) {
    switch (err.status) {
      case 400:
        // ライブラリ由来 (壊れたJSONなど) は英語のため返さず，固定メッセージにする
        console.warn(err.message)
        return c.json(
          {
            error: {
              code: 'INVALID_INPUT',
              message: 'リクエストの形式が不正です',
            },
          },
          400,
        )
      case 413:
        return c.json(
          {
            error: { code: 'TOO_LARGE', message: 'リクエストが大きすぎます' },
          },
          413,
        )
      case 429:
        return c.json(
          {
            error: {
              code: 'RATE_LIMITED',
              message: 'リクエストが多すぎます。しばらく待ってください',
            },
          },
          429,
        )
      case 404:
        return c.json(
          {
            error: {
              code: 'NOT_FOUND',
              message: 'リクエストされたリソースが存在しません',
            },
          },
          404,
        )
    }
  }

  // 例外は全て秘匿し，500に落とす (詳細はログにだけ出す)
  console.error(err)
  return c.json(
    {
      error: {
        code: 'INTERNAL',
        message: 'サーバー内部でエラーが発生しました',
      },
    },
    500,
  )
}
