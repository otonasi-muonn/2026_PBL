import { Hono } from 'hono'
import { createFactory } from 'hono/factory'
import type { Env } from '../types'
import { jsonValidator } from '../validator'
import {
  RSES_RECORD_KIND,
  RSES_RECORD_SCHEMA_VERSION,
  rsesOutputSchema,
  rsesSubmissionInputSchema,
  type RsesRecord,
} from '../schemas'
import { scoreRses } from '../services/scoreRses'
import { isGasConfigured, writeRsesRecord } from '../services/writeRsesRecord'

const questionnaires = new Hono<Env>()
const factory = createFactory<Env>()

// POST /api/questionnaires/rses-j/score
// 回答を採点し，GAS経由でスプレッドシートに書き込んでから採点結果を返す
const rsesJScoreHandlers = factory.createHandlers(
  jsonValidator(rsesSubmissionInputSchema),
  async (c) => {
    const input = c.req.valid('json')
    // 採点結果も出力スキーマで検証 (失敗は実装のバグに起因するので，errorHandlerで 500)
    const result = rsesOutputSchema.parse(scoreRses(input))

    if (isGasConfigured(c.env)) {
      const record: RsesRecord = {
        schemaVersion: RSES_RECORD_SCHEMA_VERSION,
        kind: RSES_RECORD_KIND,
        ...input,
        ...result,
      }
      // 失敗したら GasError を投げ，errorHandlerで 502 / 504 に落とす
      // 保存できていない採点結果は返さず，クライアントに同じ `responseId` で再送してもらう
      await writeRsesRecord(c.env, record)
    } else {
      // ローカル開発・テストでは書き込み先が無いためスキップ
      console.warn('GAS is not configured; skipped writing RSES-J record')
    }

    return c.json(result)
  },
)

questionnaires.post('/rses-j/score', ...rsesJScoreHandlers)

export default questionnaires
