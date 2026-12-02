// 同時に実行すると結果が変わる処理（今日のタスクの完了と節目の判定など）を、1 つずつ順番に実行する。
// Web Locks API が使えるブラウザでは、同じ名前の処理は別のタブとも順番を守る。
// 使えない環境（古いブラウザ・テスト）では、このタブの中だけで順番を守る。

let localQueue: Promise<unknown> = Promise.resolve()

/**
 * 同じ name の処理が終わってから work を実行する（前の処理が失敗しても止めない）。
 * Web Locks API が使えない環境では、name に関係なく 1 列に並べて実行する。
 */
export function runExclusive<T>(
  name: string,
  work: () => Promise<T>,
): Promise<T> {
  const locks: LockManager | undefined =
    typeof navigator === 'undefined' ? undefined : navigator.locks
  if (locks) return locks.request(name, work)

  const result = localQueue.then(work)
  localQueue = result.catch(() => undefined)
  return result
}
