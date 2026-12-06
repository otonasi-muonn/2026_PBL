import app from '../src/index'
import type { Bindings } from '../src/types'

type RateLimiter = Bindings['RATE_LIMITER']

const mockRateLimiter: RateLimiter = {
  limit: async () => ({ success: true }),
}

// テスト用の環境変数 (c.env に入るもの)
// Bindings に項目が増えたら，ここにも追加する
export function createTestEnv(overrides: Partial<Bindings> = {}): Bindings {
  return {
    LLM_API_KEY: 'test-key',
    LLM_BASE_URL: 'http://localhost:0',
    SPLIT_MODEL: 'test-model',
    PRAISE_MODEL: 'test-model',
    SPLIT_FALLBACK_MODEL: 'test-fallback-model',
    PRAISE_FALLBACK_MODEL: 'test-fallback-model',
    ALLOWED_ORIGIN: 'http://localhost:5173',
    USE_MOCK: 'true',
    RATE_LIMITER: mockRateLimiter,
    ...overrides,
  }
}
// JSON を POST する
export function postJson(
  path: string,
  body: unknown,
  env: Bindings = createTestEnv(),
) {
  return app.request(
    path,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    env,
  )
}
