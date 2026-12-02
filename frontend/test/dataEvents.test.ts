import { beforeEach, describe, expect, test } from 'bun:test'
import { resetDatabase, waitFor } from './setup'
import { onDataChanged } from '../src/lib/dataEvents'
import { getDb, runWriteTransaction } from '../src/lib/db'
import { createTask } from '../src/lib/taskRepository'

beforeEach(resetDatabase)

/** 別のタブの代わりに、同じ名前のチャンネルで通知を受け取る */
function listenAsAnotherTab() {
  const receiver = new BroadcastChannel('pbl-todo-data')
  let received = 0
  receiver.onmessage = () => {
    received += 1
  }
  return {
    count: () => received,
    close: () => receiver.close(),
  }
}

describe('別のタブへの通知', () => {
  test('このタブに購読者がいなくても、書き込みを別のタブへ知らせる', async () => {
    const otherTab = listenAsAnotherTab()
    try {
      await createTask({ title: '購読者がいないときの書き込み' })
      await waitFor(() => otherTab.count() === 1)
    } finally {
      otherTab.close()
    }
  })

  test('最後の購読をやめた後の書き込みも、別のタブへ知らせる', async () => {
    const otherTab = listenAsAnotherTab()
    try {
      const stop = onDataChanged(() => undefined)
      await createTask({ title: '購読中' })
      stop()
      await createTask({ title: '購読をやめた後' })
      await waitFor(() => otherTab.count() === 2)
    } finally {
      otherTab.close()
    }
  })
})

describe('書き込みトランザクション', () => {
  test('途中で例外が出たら、それまでの書き込みも残さない（ロールバック）', async () => {
    const marker = {
      key: 'marker',
      value: '途中まで書いた値',
      updatedAt: '2026-12-02T00:00:00.000Z',
    }
    let thrown: unknown = null
    try {
      await runWriteTransaction(['meta'], async (tx) => {
        await tx.objectStore('meta').add(marker)
        throw new Error('途中で失敗')
      })
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(Error)
    const db = await getDb()
    expect(await db.get('meta', 'marker')).toBeUndefined()
  })
})
