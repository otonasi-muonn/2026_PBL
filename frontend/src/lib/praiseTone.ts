import type { PraiseTone } from '../types/praise'
import { DEFAULT_PRAISE_TONE } from './api'
import { DataOperationError } from './dataErrors'
import { emitDataChanged } from './dataEvents'
import { nowIso } from './dateUtils'
import { getDb, runWriteTransaction } from './db'
import type { ClockOptions } from './taskRepository'

// 褒め言葉の口調の設定。IndexedDB の meta ストアに保存し、画面間で共有する。

const PRAISE_TONE_KEY = 'praiseTone'

export const PRAISE_TONE_OPTIONS: {
  value: PraiseTone
  label: string
  description: string
}[] = [
  {
    value: 'gentle',
    label: '穏やか',
    description: '寄り添うような、やさしい言葉',
  },
  {
    value: 'energetic',
    label: '元気',
    description: '明るく勢いのある言葉',
  },
  {
    value: 'polite',
    label: '丁寧',
    description: '落ち着いた敬語の言葉',
  },
]

function isPraiseTone(value: unknown): value is PraiseTone {
  return value === 'gentle' || value === 'energetic' || value === 'polite'
}

/** 保存されている褒め言葉の口調を返す（未設定・不正値なら既定の 'gentle'） */
export async function getPraiseTone(): Promise<PraiseTone> {
  const db = await getDb()
  const record = await db.get('meta', PRAISE_TONE_KEY)
  return isPraiseTone(record?.value) ? record.value : DEFAULT_PRAISE_TONE
}

/** 褒め言葉の口調を保存し、画面へ変更を通知する */
export async function setPraiseTone(
  tone: PraiseTone,
  options: ClockOptions = {},
): Promise<PraiseTone> {
  if (!isPraiseTone(tone)) {
    throw new DataOperationError('invalid', '褒め言葉の口調が正しくありません')
  }
  const timestamp = nowIso(options.now)
  await runWriteTransaction(['meta'], async (tx) => {
    await tx.objectStore('meta').put({
      key: PRAISE_TONE_KEY,
      value: tone,
      updatedAt: timestamp,
    })
  })
  emitDataChanged()
  return tone
}
