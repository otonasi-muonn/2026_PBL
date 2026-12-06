import { createMiddleware } from 'hono/factory'
import { Env } from './types'
import { HTTPException } from 'hono/http-exception'

export const rateLimit = createMiddleware<Env>(async (c, next) => {
  // `/api/health` とCORSプリフライトは除外する
  if (c.req.path === '/api/health' || c.req.method === 'OPTIONS') {
    return next()
  }

  // `CF-Connecting-IP` はスプーフィング不可能なためキーとして信用する
  // 複数のユーザーが単一のIPアドレスを共有する可能性があるため，
  // 本来であればIPアドレスではなく特定のユーザーまたはユーザーグループを表すキーを使用するべき
  const key = c.req.header('CF-connecting-IP') ?? 'unknown'
  const { success } = await c.env.RATE_LIMITER.limit({ key })
  if (!success) {
    throw new HTTPException(429)
  }

  await next()
})
