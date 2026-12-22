import type { RsesFailureReason } from './api'

/** 採点に失敗した理由ごとに，利用者へ出す文言を選択 */
export function rsesFailureMessage(reason: RsesFailureReason): string {
  const retry = 'もう一度「回答を完了する」を押してください。'
  switch (reason) {
    case 'invalid_input':
      return 'まだ回答していない設問があります。すべての設問に回答してください。'
    case 'rate_limited':
      return `短時間に何度も送信されました。少し時間をおいてから、${retry}`
    case 'timeout':
      return `採点の応答に時間がかかりすぎました。${retry}`
    case 'network_error':
      return `サーバーに接続できませんでした。通信状況を確認して、${retry}`
    case 'save_failed':
      return `回答を保存できませんでした。回答は残っているので、時間をおいて、${retry}`
    case 'http_error':
    case 'invalid_response':
      return `採点に失敗しました。時間をおいて、${retry}`
  }
}
