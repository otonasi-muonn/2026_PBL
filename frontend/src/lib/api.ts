import type { PraiseSource, PraiseTone } from '../types/praise'
import { PRAISE_MESSAGE_MAX_LENGTH } from './praiseRepository'
import {
  TASK_DESCRIPTION_MAX_LENGTH,
  TASK_TITLE_MAX_LENGTH,
} from './taskRepository'
import type {
  RsesScoreResultData,
  RsesSubmission,
} from '../types/questionnaire'

// バックエンド API（backend/docs/DESIGN.md）の呼び出し。
// 利用者が AI 機能を明示的に使ったときだけ呼ぶ（タスクの保存では呼ばない）。
// 失敗しても例外は投げず、呼び出し側がフォールバックできる結果を返す。

/** タスク分割のタイムアウト */
export const SPLIT_TIMEOUT_MS = 35_000
/** 褒め言葉のタイムアウト */
export const PRAISE_TIMEOUT_MS = 15_000
/** RSESアンケート スコア計算のタイムアウト */
export const RSES_TIMEOUT_MS = 10_000
/** 口調を選ぶ画面が無いため、常にこの口調を使う */
export const DEFAULT_PRAISE_TONE: PraiseTone = 'gentle'

export const SPLIT_MIN_SUBTASKS = 2
export const SPLIT_MAX_SUBTASKS = 5

export const RSES_ITEM_COUNT = 10 // RSES-J の項目数
export const RSES_ITEM_SCORE_MIN = 1 // RSES-J の項目の最小スコア
export const RSES_ITEM_SCORE_MAX = 4 // RSES-J の項目の最大スコア
export const RSES_TOTAL_SCORE_MIN = RSES_ITEM_COUNT * RSES_ITEM_SCORE_MIN // RSES-J の合計スコアの最小値(10)
export const RSES_TOTAL_SCORE_MAX = RSES_ITEM_COUNT * RSES_ITEM_SCORE_MAX // RSES-J の合計スコアの最大値(40)

/** API が使えないときに表示する褒め言葉（既存の今日のタスク画面と同じ内容） */
export const FALLBACK_PRAISE_MESSAGES = [
  '一歩ずつ着実に進んでいますね。その調子です！',
  'よく頑張りました！今日の積み重ねが確実に力になっています。',
  'タスクを完了できましたね。小さな達成の積み重ねが大事です。',
  'お疲れさまです。ここまで進められたのは立派な成果です。',
]

export type FetchFunction = (
  url: string,
  init: RequestInit,
) => Promise<Response>

export type ApiOptions = {
  /** テストで差し替えるための fetch */
  fetch?: FetchFunction
  timeoutMs?: number
}

/** AI 分割の候補（まだ保存していない） */
export type SplitCandidate = { title: string; description: string }

export type SplitFailureReason =
  | 'http_error' // 200 以外の応答（入力エラー・LLM のエラー・レート制限など）
  | 'timeout'
  | 'network_error'
  | 'invalid_response' // 形式が仕様と違う

export type SplitResult =
  | { ok: true; subtasks: SplitCandidate[] }
  | { ok: false; reason: SplitFailureReason }

export type PraiseMessageResult = { message: string; source: PraiseSource }

export type RsesFailureReason =
  | 'invalid_input' // 回答が10件揃っていない（通信しない）
  | 'rate_limited' // 429（短時間に送りすぎ）
  | 'http_error' // 429 以外の 200 でない応答
  | 'save_failed' // GAS への保存失敗 (502 GAS_ERROR / 504 GAS_TIMEOUT)
  | 'timeout'
  | 'network_error'
  | 'invalid_response' // 形式が仕様と違う

export type RsesResult =
  | { ok: true; score: RsesScoreResultData }
  | { ok: false; reason: RsesFailureReason }

const defaultFetch: FetchFunction = (url, init) => fetch(url, init)

function isTimeoutError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    error.name === 'TimeoutError'
  )
}

async function postJson(
  url: string,
  body: unknown,
  timeoutMs: number,
  options: ApiOptions,
): Promise<Response> {
  const doFetch = options.fetch ?? defaultFetch
  return doFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(options.timeoutMs ?? timeoutMs),
  })
}

/** /api/tasks/split の応答を確かめて候補にする。仕様に合わなければ null */
export function parseSplitResponse(data: unknown): SplitCandidate[] | null {
  if (typeof data !== 'object' || data === null) return null
  const subtasks: unknown = (data as { subtasks?: unknown }).subtasks
  if (
    !Array.isArray(subtasks) ||
    subtasks.length < SPLIT_MIN_SUBTASKS ||
    subtasks.length > SPLIT_MAX_SUBTASKS
  ) {
    return null
  }
  const candidates: SplitCandidate[] = []
  for (const item of subtasks) {
    if (typeof item !== 'object' || item === null) return null
    const { title, description } = item as {
      title?: unknown
      description?: unknown
    }
    if (typeof title !== 'string') return null
    const trimmedTitle = title.trim()
    if (
      trimmedTitle.length === 0 ||
      trimmedTitle.length > TASK_TITLE_MAX_LENGTH
    ) {
      return null
    }
    // 説明が無いときは空文字にする。あるのに文字列でない（数値・null など）なら不正な応答
    if (description !== undefined && typeof description !== 'string') {
      return null
    }
    const trimmedDescription = (description ?? '').trim()
    if (trimmedDescription.length > TASK_DESCRIPTION_MAX_LENGTH) return null
    candidates.push({ title: trimmedTitle, description: trimmedDescription })
  }
  return candidates
}

/** タスクを AI で分割する。結果は保存前の候補として扱う */
export async function requestTaskSplit(
  input: { title: string; description?: string },
  options: ApiOptions = {},
): Promise<SplitResult> {
  const body: { title: string; description?: string } = {
    title: input.title.trim(),
  }
  const description = input.description?.trim()
  if (description) body.description = description

  let response: Response
  try {
    response = await postJson(
      '/api/tasks/split',
      body,
      SPLIT_TIMEOUT_MS,
      options,
    )
  } catch (error) {
    return {
      ok: false,
      reason: isTimeoutError(error) ? 'timeout' : 'network_error',
    }
  }
  // 仕様では 200 だけが成功（201 などの 2xx も失敗として扱う）
  if (response.status !== 200) return { ok: false, reason: 'http_error' }
  try {
    const subtasks = parseSplitResponse(await response.json())
    return subtasks
      ? { ok: true, subtasks }
      : { ok: false, reason: 'invalid_response' }
  } catch (error) {
    return {
      ok: false,
      reason: isTimeoutError(error) ? 'timeout' : 'invalid_response',
    }
  }
}

/** 固定リストから褒め言葉を 1 つ選ぶ */
export function pickFallbackPraise(random: () => number = Math.random): string {
  const index = Math.floor(random() * FALLBACK_PRAISE_MESSAGES.length)
  return FALLBACK_PRAISE_MESSAGES[
    Math.min(Math.max(index, 0), FALLBACK_PRAISE_MESSAGES.length - 1)
  ]
}

/** 褒め言葉を生成する。失敗したら固定リストの褒め言葉を返す（例外は投げない） */
export async function requestPraiseMessage(
  input: { taskTitle: string; parentTitle?: string | null; tone?: PraiseTone },
  options: ApiOptions & { random?: () => number } = {},
): Promise<PraiseMessageResult> {
  const body: { taskTitle: string; parentTitle?: string; tone: PraiseTone } = {
    taskTitle: input.taskTitle.trim(),
    tone: input.tone ?? DEFAULT_PRAISE_TONE,
  }
  const parentTitle = input.parentTitle?.trim()
  if (parentTitle) body.parentTitle = parentTitle

  try {
    const response = await postJson(
      '/api/praise',
      body,
      PRAISE_TIMEOUT_MS,
      options,
    )
    if (response.status === 200) {
      const data: unknown = await response.json()
      const message: unknown =
        typeof data === 'object' && data !== null
          ? (data as { message?: unknown }).message
          : undefined
      if (typeof message === 'string') {
        const trimmed = message.trim()
        if (trimmed.length > 0 && trimmed.length <= PRAISE_MESSAGE_MAX_LENGTH) {
          return { message: trimmed, source: 'api' }
        }
      }
    }
  } catch {
    // タイムアウト・通信エラー・壊れた JSON はフォールバックする
  }
  return { message: pickFallbackPraise(options.random), source: 'fallback' }
}

// RSES-J の採点結果を取得するAPI

/** /api/questionnaires/rses-j/score の応答を確かめる。仕様に合わなければ null */
export function parseRsesScoreResponse(
  data: unknown,
): RsesScoreResultData | null {
  if (typeof data !== 'object' || data === null) return null

  const { itemScores, totalScore } = data as {
    itemScores?: unknown
    totalScore?: unknown
  }

  // 項目数（10件）と一致しなければ不正な応答
  if (!Array.isArray(itemScores) || itemScores.length !== RSES_ITEM_COUNT) {
    return null
  }

  let calculatedSum = 0
  const validatedScores: number[] = []

  for (const score of itemScores) {
    // 各項目は 1〜4 の整数のみ有効
    if (
      typeof score !== 'number' ||
      !Number.isInteger(score) ||
      score < RSES_ITEM_SCORE_MIN ||
      score > RSES_ITEM_SCORE_MAX
    ) {
      return null
    }
    validatedScores.push(score)
    calculatedSum += score
  }

  // totalScore は 10〜40 の整数で、かつ itemScores の合計と一致する必要がある
  if (
    typeof totalScore !== 'number' ||
    !Number.isInteger(totalScore) ||
    totalScore < RSES_TOTAL_SCORE_MIN ||
    totalScore > RSES_TOTAL_SCORE_MAX ||
    totalScore !== calculatedSum
  ) {
    return null
  }

  return { itemScores: validatedScores, totalScore }
}

/** RSES-J の採点結果を取得する。失敗したら理由を返す（例外は投げない） */
export async function requestRsesScore(
  submission: RsesSubmission,
  options: ApiOptions = {},
): Promise<RsesResult> {
  // 10問揃っていない場合は通信せずに失敗とする
  if (submission.answers.length !== RSES_ITEM_COUNT) {
    return { ok: false, reason: 'invalid_input' }
  }

  let response: Response
  try {
    response = await postJson(
      '/api/questionnaires/rses-j/score',
      submission,
      RSES_TIMEOUT_MS,
      options,
    )
  } catch (error) {
    return {
      ok: false,
      reason: isTimeoutError(error) ? 'timeout' : 'network_error',
    }
  }
  if (response.status === 429) return { ok: false, reason: 'rate_limited' }
  // 仕様では 200 だけが成功（201 などの 2xx も失敗として扱う）
  if (response.status !== 200) {
    // 保存失敗 (502 GAS_ERROR / 504 GAS_TIMEOUT) は専用の理由にする
    if (response.status === 502 || response.status === 504) {
      try {
        const data: unknown = await response.json()
        const code =
          typeof data === 'object' && data !== null && 'error' in data
            ? (data as { error?: { code?: unknown } }).error?.code
            : undefined
        if (code === 'GAS_ERROR' || code === 'GAS_TIMEOUT') {
          return { ok: false, reason: 'save_failed' }
        }
      } catch {
        // 本文が読めなければ通常の http_error として扱う
      }
    }
    return { ok: false, reason: 'http_error' }
  }
  try {
    const score = parseRsesScoreResponse(await response.json())
    return score
      ? { ok: true, score }
      : { ok: false, reason: 'invalid_response' }
  } catch (error) {
    return {
      ok: false,
      reason: isTimeoutError(error) ? 'timeout' : 'invalid_response',
    }
  }
}
