// データが変わったことを画面側（lib/appData.ts のストア）へ知らせる。
// 同じタブの中は関数呼び出しで、別のタブへは BroadcastChannel で知らせる。

type Listener = () => void

const CHANNEL_NAME = 'pbl-todo-data'
const listeners = new Set<Listener>()
let channel: BroadcastChannel | null = null

function notifyListeners() {
  for (const listener of [...listeners]) listener()
}

/**
 * 別タブとのチャンネル。最初に使うときに開き、タブ（ページ）を閉じるまで開いたままにする。
 * このタブに購読者がいなくても、書き込みを別タブへ知らせられるようにするため。
 */
function getChannel(): BroadcastChannel | null {
  if (channel === null && typeof BroadcastChannel === 'function') {
    channel = new BroadcastChannel(CHANNEL_NAME)
    channel.onmessage = notifyListeners
    // Node / Bun（テスト）では、開いたままのチャンネルがプロセスの終了を妨げないようにする
    ;(channel as BroadcastChannel & { unref?: () => void }).unref?.()
  }
  return channel
}

/** 書き込みが確定した後にリポジトリから呼ぶ */
export function emitDataChanged(): void {
  notifyListeners()
  // 自分のタブの channel には届かない（BroadcastChannel の仕様）ため、二重通知にはならない
  getChannel()?.postMessage('changed')
}

/** 変更の通知を受け取る（別タブの変更も含む）。戻り値の関数で受け取りをやめる */
export function onDataChanged(listener: Listener): () => void {
  listeners.add(listener)
  getChannel()
  return () => {
    listeners.delete(listener)
  }
}
