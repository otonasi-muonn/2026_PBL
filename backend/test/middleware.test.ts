import { describe, expect, test } from 'bun:test'
import app from '../src/index'
import { createTestEnv, postJson } from './helpers'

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

// フロントエンドと API は同一オリジンで動くため，CORS は許可しない
describe('CORS', () => {
  const OTHER_ORIGIN = 'https://evil.example.com'

  test('別オリジンのプリフライトは許可されない', async () => {
    const res = await app.request(
      '/api/tasks/split',
      {
        method: 'OPTIONS',
        headers: {
          Origin: OTHER_ORIGIN,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'Content-Type',
        },
      },
      createTestEnv(),
    )
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
    expect(res.headers.get('Access-Control-Allow-Methods')).toBeNull()
  })

  test('別オリジンからのリクエストには Access-Control-Allow-Origin が付かない', async () => {
    const res = await app.request(
      '/api/health',
      { headers: { Origin: OTHER_ORIGIN } },
      createTestEnv(),
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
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
