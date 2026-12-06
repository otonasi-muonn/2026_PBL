import { describe, expect, test } from 'bun:test'
import app from '../src/index'
import type { Bindings } from '../src/types'
import { createTestEnv, postJson } from './helpers'

const ALLOWED_ORIGIN = 'http://localhost:5173'

// limit() の結果を固定し，呼ばれた回数を数えるレートリミッタ
function fakeRateLimiter(success: boolean) {
  let calls = 0
  const limiter: Bindings['RATE_LIMITER'] = {
    limit: async () => {
      calls++
      return { success }
    },
  }
  return { limiter, getCalls: () => calls }
}

describe('レート制限', () => {
  test('limit() が失敗を返すとき 429 RATE_LIMITED が返る', async () => {
    const { limiter, getCalls } = fakeRateLimiter(false)
    const res = await postJson(
      '/api/praise',
      { taskTitle: 'テスト' },
      createTestEnv({ RATE_LIMITER: limiter }),
    )

    expect(res.status).toBe(429)
    const body = (await res.json()) as { error: { code: string } }
    expect(body.error.code).toBe('RATE_LIMITED')
    expect(getCalls()).toBe(1)
  })

  test('/api/health では limit() が呼ばれない', async () => {
    const { limiter, getCalls } = fakeRateLimiter(false)
    const res = await app.request(
      '/api/health',
      {},
      createTestEnv({ RATE_LIMITER: limiter }),
    )

    expect(res.status).toBe(200)
    expect(getCalls()).toBe(0)
  })

  test('CORSプリフライトでは limit() が呼ばれない', async () => {
    const { limiter, getCalls } = fakeRateLimiter(false)
    const res = await app.request(
      '/api/praise',
      {
        method: 'OPTIONS',
        headers: {
          Origin: ALLOWED_ORIGIN,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'Content-Type',
        },
      },
      createTestEnv({ RATE_LIMITER: limiter }),
    )

    expect(res.status).toBe(204)
    expect(getCalls()).toBe(0)
  })

  test('429 のレスポンスにもCORSヘッダが付く', async () => {
    const { limiter } = fakeRateLimiter(false)
    const res = await app.request(
      '/api/praise',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: ALLOWED_ORIGIN,
        },
        body: JSON.stringify({ taskTitle: 'テスト' }),
      },
      createTestEnv({ RATE_LIMITER: limiter }),
    )

    expect(res.status).toBe(429)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ALLOWED_ORIGIN)
  })
})
