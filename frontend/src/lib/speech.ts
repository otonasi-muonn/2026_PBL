// テキストの読み上げ．今はWeb Speech API
// 将来クラウド TTS 等へ切り替えるときは，このファイルの中身だけを差し替える．

export type SpeechOptions = {
  lang?: string
}

const DEFAULT_SPEECH_LANG = 'ja-JP'

/** このブラウザでWeb Speech API が使えるかどうか */
export function isSpeechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window
}

/** 再生中の音声を止める */
export function stopSpeech(): void {
  if (!isSpeechSupported()) return
  window.speechSynthesis.cancel()
}

/** テキストを読み上げる．再生中のものがあれば止めてから再生する*/
export function speakText(text: string, options: SpeechOptions = {}): void {
  if (!isSpeechSupported()) return
  const trimmed = text.trim()
  if (trimmed === '') return
  window.speechSynthesis.cancel()
  const utterance = new SpeechSynthesisUtterance(trimmed)
  utterance.lang = options.lang ?? DEFAULT_SPEECH_LANG
  window.speechSynthesis.speak(utterance)
}
