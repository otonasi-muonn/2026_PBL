import { describe, expect, test } from 'bun:test'
import app from '../src/index'
import { createTestEnv } from './helpers'

describe('GET /api/health', () => {
  test('200 と { status: "ok" } を返す', async () => {
    const res = await app.request('/api/health', {}, createTestEnv())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ok' })
  })
})
