import { describe, expect, test } from 'bun:test'
import { runExclusive } from '../src/lib/exclusive'

/** 外から好きなときに終わらせられる Promise */
function deferred() {
  let resolve: () => void = () => undefined
  let reject: (error: Error) => void = () => undefined
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('runExclusive', () => {
  test('前の処理が終わるまで、次の処理を始めない', async () => {
    const log: string[] = []
    const first = deferred()
    const a = runExclusive('test', async () => {
      log.push('A 開始')
      await first.promise
      log.push('A 終了')
      return 'A'
    })
    const b = runExclusive('test', async () => {
      log.push('B 開始')
      return 'B'
    })
    await Promise.resolve()
    expect(log).toEqual(['A 開始'])
    first.resolve()
    expect(await a).toBe('A')
    expect(await b).toBe('B')
    expect(log).toEqual(['A 開始', 'A 終了', 'B 開始'])
  })

  test('前の処理が失敗しても、次の処理は実行される', async () => {
    const first = deferred()
    const a = runExclusive('test', () => first.promise)
    const b = runExclusive('test', async () => '後の処理')
    first.reject(new Error('失敗'))
    await expect(a).rejects.toThrow('失敗')
    expect(await b).toBe('後の処理')
  })

  test('Web Locks API がある環境では navigator.locks.request に委譲する', async () => {
    const requested: string[] = []
    const originalDescriptor = Object.getOwnPropertyDescriptor(
      navigator,
      'locks',
    )
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: async <T>(name: string, work: () => Promise<T>) => {
          requested.push(name)
          return work()
        },
      },
    })
    try {
      const value = await runExclusive('lock-name', async () => 42)
      expect(value).toBe(42)
      expect(requested).toEqual(['lock-name'])
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(navigator, 'locks', originalDescriptor)
      } else {
        Reflect.deleteProperty(navigator, 'locks')
      }
    }
  })
})
