import { DataOperationError } from './dataErrors'
import { emitDataChanged } from './dataEvents'
import { nowIso } from './dateUtils'
import { getDb, runWriteTransaction } from './db'
import type { ClockOptions } from './taskRepository'

// ユーザー名とプロフィールアイコンの保存（IndexedDB の meta ストア）。
// 研究用データ書き出し（researchExport.ts）からは参照しないため、自由記述のユーザー名が外部出力に混入しない。

const USER_PROFILE_KEY = 'userProfile'
export const USER_NAME_MAX_LENGTH = 30
const MAX_AVATAR_DATA_URL_LENGTH = 200_000
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024
const AVATAR_CANVAS_SIZE = 128

export type UserProfile = {
  name: string
  /** 'initial' = 名前の頭文字、'preset:<key>' = プリセットアイコン、'data:image/...' = 画像データURL */
  icon: string
}

export const DEFAULT_USER_PROFILE: UserProfile = {
  name: 'サンプルユーザー',
  icon: 'initial',
}

export const PRESET_AVATAR_OPTIONS: {
  id: string
  label: string
  symbol: string
}[] = [
  { id: 'initial', label: '頭文字', symbol: '' },
  { id: 'preset:leaf', label: 'わかば', symbol: '🌿' },
  { id: 'preset:sun', label: 'ひだまり', symbol: '☀️' },
  { id: 'preset:moon', label: 'つき', symbol: '🌙' },
  { id: 'preset:star', label: 'ほし', symbol: '✨' },
  { id: 'preset:book', label: 'ほん', symbol: '📖' },
  { id: 'preset:coffee', label: 'ひと息', symbol: '☕' },
  { id: 'preset:cat', label: 'ねこ', symbol: '🐱' },
]

const PRESET_SYMBOLS = new Map(
  PRESET_AVATAR_OPTIONS.filter((item) => item.id !== 'initial').map((item) => [
    item.id,
    item.symbol,
  ]),
)

function isValidAvatarIcon(icon: unknown): icon is string {
  if (typeof icon !== 'string') return false
  if (icon === 'initial') return true
  if (PRESET_SYMBOLS.has(icon)) return true
  return (
    icon.startsWith('data:image/') && icon.length <= MAX_AVATAR_DATA_URL_LENGTH
  )
}

function firstGrapheme(text: string): string {
  const trimmed = text.trim()
  return [...trimmed][0] ?? 'サ'
}

export type AvatarDisplay =
  { kind: 'image'; src: string } | { kind: 'text'; text: string }

/** サイドバーやマイページで表示するアバター内容を返す */
export function resolveAvatarDisplay(profile: UserProfile): AvatarDisplay {
  if (profile.icon.startsWith('data:image/')) {
    return { kind: 'image', src: profile.icon }
  }
  const symbol = PRESET_SYMBOLS.get(profile.icon)
  if (symbol) {
    return { kind: 'text', text: symbol }
  }
  return { kind: 'text', text: firstGrapheme(profile.name) }
}

/** 保存されているユーザープロフィールを返す（未設定時は既定値） */
export async function getUserProfile(): Promise<UserProfile> {
  const db = await getDb()
  const record = await db.get('meta', USER_PROFILE_KEY)
  if (!record?.value) return DEFAULT_USER_PROFILE
  try {
    const parsed = JSON.parse(record.value) as Partial<UserProfile>
    const name =
      typeof parsed.name === 'string' &&
      parsed.name.trim().length > 0 &&
      parsed.name.trim().length <= USER_NAME_MAX_LENGTH
        ? parsed.name.trim()
        : DEFAULT_USER_PROFILE.name
    const icon = isValidAvatarIcon(parsed.icon)
      ? parsed.icon
      : DEFAULT_USER_PROFILE.icon
    return { name, icon }
  } catch {
    return DEFAULT_USER_PROFILE
  }
}

/** ユーザープロフィールを保存し、サイドバーなど全画面へ変更を通知する */
export async function saveUserProfile(
  input: UserProfile,
  options: ClockOptions = {},
): Promise<UserProfile> {
  const name = input.name.trim()
  if (name.length === 0 || name.length > USER_NAME_MAX_LENGTH) {
    throw new DataOperationError(
      'invalid',
      `ユーザー名は1〜${USER_NAME_MAX_LENGTH}文字で入力してください`,
    )
  }
  if (!isValidAvatarIcon(input.icon)) {
    throw new DataOperationError(
      'invalid',
      'プロフィールアイコンの形式が正しくありません',
    )
  }
  const next: UserProfile = { name, icon: input.icon }
  const timestamp = nowIso(options.now)
  await runWriteTransaction(['meta'], async (tx) => {
    await tx.objectStore('meta').put({
      key: USER_PROFILE_KEY,
      value: JSON.stringify(next),
      updatedAt: timestamp,
    })
  })
  emitDataChanged()
  return next
}

/** 画像ファイルを正方形（128x128）に縮小した Data URL に変換する */
export async function imageFileToAvatarDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new DataOperationError('invalid', '画像ファイルを選んでください')
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new DataOperationError(
      'invalid',
      '画像サイズは10MB以下のものを選んでください',
    )
  }
  const objectUrl = URL.createObjectURL(file)
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = () =>
        reject(new DataOperationError('invalid', '画像を読み込めませんでした'))
      img.src = objectUrl
    })
    const side = Math.min(image.naturalWidth, image.naturalHeight)
    if (side <= 0) {
      throw new DataOperationError('invalid', '画像を読み込めませんでした')
    }
    const sx = (image.naturalWidth - side) / 2
    const sy = (image.naturalHeight - side) / 2
    const canvas = document.createElement('canvas')
    canvas.width = AVATAR_CANVAS_SIZE
    canvas.height = AVATAR_CANVAS_SIZE
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      throw new DataOperationError('invalid', '画像を処理できませんでした')
    }
    ctx.drawImage(
      image,
      sx,
      sy,
      side,
      side,
      0,
      0,
      AVATAR_CANVAS_SIZE,
      AVATAR_CANVAS_SIZE,
    )
    return canvas.toDataURL('image/png')
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}
