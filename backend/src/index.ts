import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { logger } from 'hono/logger'
import praise from './routes/praise'
import questionnaires from './routes/questionnaires'
import tasks from './routes/tasks'
import type { Env } from './types'
import { errorHandler } from './errors'
import { z } from 'zod'
import { secureHeaders } from 'hono/secure-headers'
import { bodyLimit } from 'hono/body-limit'
import { rateLimit } from './rateLimit'

// メッセージ日本語化
z.config(z.locales.ja())

const app = new Hono<Env>()
app.use(
  '*',
  logger(),
  secureHeaders({
    // レスポンスのHTML描画・フレーム内へ埋め込まれたりするのを防ぐ
    // MEMO: HTMLを返すエンドポイントを追加する場合，個別のCSPが必要
    contentSecurityPolicy: {
      defaultSrc: ["'none'"],
      frameAncestors: ["'none'"],
    },
    xFrameOptions: 'DENY',
  }),
)

app.use('*', async (c, next) => {
  await next()
  // レスポンスの中間キャッシュ禁止
  c.header('Cache-Control', 'no-store')
})

app.use(
  '/api/*',
  cors({
    origin: (origin, c) => (origin === c.env.ALLOWED_ORIGIN ? origin : null),
    // 現時点では GET / POST しか使用していないため
    allowMethods: ['GET', 'POST'],
    allowHeaders: ['Content-Type'],
    maxAge: 600,
  }),

  // 日本語1文字はUTF-8で3バイトなため，タイトル100文字 + 本文500文字で約1.8KB+
  bodyLimit({
    maxSize: 4 * 1024,
  }),

  rateLimit,
)
app.onError(errorHandler)

// Honoでは404は onError で処理されないため，別で定義
app.notFound((c) =>
  c.json(
    {
      error: {
        code: 'NOT_FOUND',
        message: 'リクエストされたリソースが存在しません',
      },
    },
    404,
  ),
)

const api = new Hono<Env>()

api.get('/health', (c) => {
  return c.json({ status: 'ok' })
})

api.route('/tasks', tasks)
api.route('/praise', praise)
api.route('/questionnaires', questionnaires)

app.route('/api', api)

export default app
