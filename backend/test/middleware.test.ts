import { describe, expect, test } from 'bun:test'
import app from '../src/index'
import type { Bindings } from '../src/types'
import { createTestEnv, postJson } from './helpers'

const ALLOWED_ORIGIN = 'http://localhost:5173'

// CORSのプリフライト (ブラウザが本番のリクエストの前に送る OPTIONS) を送る
function preflight(origin: string, env: Bindings = createTestEnv()) {
  return app.request(
    '/api/tasks/split',
    {
      method: 'OPTIONS',
      headers: {
        Origin: origin,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Content-Type',
      },
    },
    env,
  )
}

describe('セキュリティヘッダ', () => {
  // 正常なレスポンスだけでなく，エラーのレスポンスにも付くことを確認する
  test.each([
    ['200 (正常)', '/api/health', 200],
    ['404 (存在しないパス)', '/api/not-found', 404],
  ])('%s のレスポンスに付く', async (_label, path, status) => {
    const res = await app.request(path, {}, createTestEnv())
    expect(res.status).toBe(status)

    const headers = res.headers
    expect(headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(headers.get('X-Frame-Options')).toBe('DENY')
    expect(headers.get('Content-Security-Policy')).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    )
    expect(headers.get('Referrer-Policy')).toBe('no-referrer')
    expect(headers.get('Strict-Transport-Security')).not.toBeNull()
    expect(headers.get('X-XSS-Protection')).toBe('0')
    expect(headers.get('Cache-Control')).toBe('no-store')
  })
})

describe('CORS', () => {
  test('許可したオリジンのプリフライトは許可される', async () => {
    const res = await preflight(ALLOWED_ORIGIN)
    expect(res.status).toBe(204)

    const headers = res.headers
    expect(headers.get('Access-Control-Allow-Origin')).toBe(ALLOWED_ORIGIN)
    expect(headers.get('Access-Control-Allow-Methods')).toBe('GET,POST')
    expect(headers.get('Access-Control-Allow-Headers')).toBe('Content-Type')
    expect(headers.get('Access-Control-Max-Age')).toBe('600')
  })

  test.each([
    ['別のドメイン', 'http://evil.example.com'],
    ['末尾に / がある', 'http://localhost:5173/'],
    ['許可したオリジンで始まる別のドメイン', 'http://localhost:5173.evil.com'],
    ['スキームが違う', 'https://localhost:5173'],
    ['ポートが違う', 'http://localhost:3000'],
  ])('%s オリジンのプリフライトは拒否される', async (_label, origin) => {
    const res = await preflight(origin)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })

  test('許可したオリジンからのGETには Access-Control-Allow-Origin が付く', async () => {
    const res = await app.request(
      '/api/health',
      { headers: { Origin: ALLOWED_ORIGIN } },
      createTestEnv(),
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ALLOWED_ORIGIN)
  })

  test('許可していないオリジンからのGETには Access-Control-Allow-Origin が付かない', async () => {
    const res = await app.request(
      '/api/health',
      { headers: { Origin: 'http://evil.example.com' } },
      createTestEnv(),
    )
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })

  test('許可するオリジンは環境変数 ALLOWED_ORIGIN から読まれる', async () => {
    const env = createTestEnv({ ALLOWED_ORIGIN: 'https://app.example.com' })

    const allowed = await preflight('https://app.example.com', env)
    expect(allowed.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://app.example.com',
    )

    // 開発環境のオリジンは許可されなくなる
    const denied = await preflight(ALLOWED_ORIGIN, env)
    expect(denied.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })
})

describe('ボディサイズの制限 (4KB)', () => {
  test.each([
    ['/api/tasks/split', { title: 'a'.repeat(5000) }],
    ['/api/praise', { taskTitle: 'a'.repeat(5000) }],
  ])('%s: 4KB を超えると 413 TOO_LARGE', async (path, payload) => {
    const res = await postJson(path, payload)
    expect(res.status).toBe(413)
    expect(await res.json()).toEqual({
      error: {
        code: 'TOO_LARGE',
        message: expect.any(String),
      },
    })
  })

  test('入力の上限 (日本語でタイトル100文字 + 本文500文字) は 4KB 以内で通る', async () => {
    const res = await postJson('/api/tasks/split', {
      title: 'あ'.repeat(100),
      description: 'あ'.repeat(500),
    })
    expect(res.status).toBe(200)
  })
})
