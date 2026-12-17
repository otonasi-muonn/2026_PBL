import { GasError } from '../errors'
import { gasWriteResponseSchema, type RsesRecord } from '../schemas'
import type { GasEnv } from '../types'

/**
 * ## GASへの書き込みのタイムアウト (ms)
 */
export const GAS_TIMEOUT_MS = 8_000

/**
 * ## GASの書き込み先が設定されているか
 *
 * - `GAS_WEBAPP_URL` と `GAS_SHARED_SECRET` の両方が必要
 */
export function isGasConfigured(env: GasEnv): env is Required<GasEnv> {
  return Boolean(env.GAS_WEBAPP_URL && env.GAS_SHARED_SECRET)
}

/**
 * ## RSES-Jの回答の記録を，GAS経由でスプレッドシートに1行書き込む
 *
 * - GASのWebアプリはエラーでも `200` を返すため，成否は本文の `ok` で判断する
 * - 同じ `responseId` の行がすでにある (`duplicate: true`) 場合も成功として扱う (再送が届いただけ)
 *
 * @param env `GAS_WEBAPP_URL` と `GAS_SHARED_SECRET` (設定済みであること)
 * @param record 検証・採点済みの記録
 * @param timeoutMs タイムアウト (ms)
 * @throws {GasError} `GAS_TIMEOUT`: タイムアウトした場合
 * @throws {GasError} `GAS_ERROR`: HTTPエラー，応答が仕様外，`ok: false`，通信失敗などその他の場合
 */
export async function writeRsesRecord(
  env: Required<GasEnv>,
  record: RsesRecord,
  timeoutMs: number = GAS_TIMEOUT_MS,
): Promise<void> {
  try {
    // GASは302で別のURLにリダイレクトしてから結果を返すため，リダイレクトをたどる
    const res = await fetch(env.GAS_WEBAPP_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // `doPost()` ではヘッダを読めないため，共有シークレットは本文に入れる
      body: JSON.stringify({ token: env.GAS_SHARED_SECRET, record }),
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) {
      throw new GasError('GAS_ERROR', `GAS returned ${res.status}`)
    }

    // GoogleのエラーページなどJSONでない本文もあり得るため，文字列で受けてから解析する
    const text = await res.text()
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      throw new GasError('GAS_ERROR', 'GAS returned non-JSON response')
    }
    const parsed = gasWriteResponseSchema.safeParse(json)
    if (!parsed.success) {
      throw new GasError('GAS_ERROR', 'GAS returned unexpected response')
    }
    if (!parsed.data.ok) {
      // `unauthorized / invalid_input / busy / internal_error`
      throw new GasError('GAS_ERROR', `GAS write failed: ${parsed.data.error}`)
    }
  } catch (e) {
    if (e instanceof GasError) throw e
    if (e instanceof Error && e.name === 'TimeoutError') {
      throw new GasError('GAS_TIMEOUT', 'GAS request timed out', { cause: e })
    }
    throw new GasError('GAS_ERROR', 'GAS request failed', { cause: e })
  }
}
