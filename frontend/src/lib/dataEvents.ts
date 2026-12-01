// データが変わったことを画面側（lib/appData.ts のストア）へ知らせる。
// 同じタブの中は関数呼び出しで、別のタブへは BroadcastChannel で知らせる。

type Listener = () => void

const CHANNEL_NAME = 'pbl-todo-data'
const listeners = new Set<Listener>()
let channel: BroadcastChannel | null = null

function notifyListeners() {
  for (const listener of [...listeners]) listener()
}

/** 書き込みが確定した後にリポジトリから呼ぶ */
export function emitDataChanged(): void {
  notifyListeners()
  // 自分のタブの channel には届かない（BroadcastChannel の仕様）ため、二重通知にはならない
  channel?.postMessage('changed')
}

/** 変更の通知を受け取る。戻り値の関数で受け取りをやめる */
export function onDataChanged(listener: Listener): () => void {
  listeners.add(listener)
  if (!channel && typeof BroadcastChannel === 'function') {
    channel = new BroadcastChannel(CHANNEL_NAME)
    channel.onmessage = notifyListeners
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && channel) {
      channel.close()
      channel = null
    }
  }
}
