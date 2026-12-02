/** 文字列をファイルとしてダウンロードさせる（サーバーには送らず、ブラウザの中だけで完結する） */
export function downloadTextFile(
  fileName: string,
  text: string,
  mimeType = 'application/json',
): void {
  const blob = new Blob([text], { type: `${mimeType};charset=utf-8` })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.append(link)
  link.click()
  link.remove()
  // クリックの処理が終わってから URL を解放する
  setTimeout(() => URL.revokeObjectURL(url), 0)
}
