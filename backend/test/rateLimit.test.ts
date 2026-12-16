import { describe, expect, test } from 'bun:test'
import app from '../src/index'
import type { Bindings } from '../src/types'
import { createTestEnv, postJson } from './helpers'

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
})
