// テスト共通の準備
// - タイムゾーンを日本時間に固定する（日付の境界のテストを、実行する環境に左右されないようにする）
// - IndexedDB を fake-indexeddb に置き換える（Bun には IndexedDB が無いため）
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { closeDb } from '../src/lib/db'

process.env.TZ = 'Asia/Tokyo'

/** DB への接続を閉じ、空の IndexedDB に入れ替える（テストごとに呼ぶ） */
export async function resetDatabase(): Promise<void> {
  await closeDb()
  globalThis.indexedDB = new IDBFactory()
}

/** 条件を満たすまで待つ（ストアの非同期な読み直しを待つときに使う） */
export async function waitFor(
  condition: () => boolean,
  timeoutMs = 2000,
): Promise<void> {
  const startedAt = Date.now()
  while (!condition()) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error('条件を満たすまでにタイムアウトしました')
    }
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

/** 日時を ISO 文字列から作る（テストを読みやすくするため） */
export function at(iso: string): Date {
  return new Date(iso)
}
