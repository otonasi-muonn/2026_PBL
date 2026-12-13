import { Hono } from 'hono'
import { createFactory } from 'hono/factory'
import type { Env } from '../types'
import { jsonValidator } from '../validator'
import { rsesInputSchema, rsesOutputSchema } from '../schemas'
import { scoreRses } from '../services/scoreRses'

const questionnaires = new Hono<Env>()
const factory = createFactory<Env>()

// POST /api/questionnaires/rses-j/score
const rsesJScoreHandlers = factory.createHandlers(
  jsonValidator(rsesInputSchema),
  (c) => {
    const input = c.req.valid('json')
    // 採点結果も出力スキーマで検証 (失敗は実装のバグに起因するので，errorHandlerで500)
    const result = rsesOutputSchema.parse(scoreRses(input))
    return c.json(result)
  },
)

questionnaires.post('/rses-j/score', ...rsesJScoreHandlers)

export default questionnaires
