/**
 * ランダムな UUID（v4）を作る。
 * crypto.randomUUID は安全な接続（https / localhost）でしか使えないため、
 * 使えないとき（LAN の IP アドレスで開いた場合など）は getRandomValues で作る。
 */
export function createId(): string {
  const cryptoApi = globalThis.crypto
  if (typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID()
  }

  const bytes = new Uint8Array(16)
  cryptoApi.getRandomValues(bytes)
  bytes[6] = (bytes[6] & 0x0f) | 0x40 // バージョン 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80 // バリアント（RFC 4122）
  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-')
}
