import { openDB } from 'idb'
import type { DBSchema, IDBPDatabase, IDBPTransaction, StoreNames } from 'idb'
import type { CalendarEvent } from '../types/calendarEvent'
import type { PraiseRecord } from '../types/praise'
import type { Task, TaskActivity } from '../types/task'

// IndexedDB のスキーマと接続。画面からは直接使わず、各リポジトリ（lib/*Repository.ts）を通す。

export const DB_NAME = 'pbl-todo'
// スキーマを変えるときはバージョンを上げ、upgrade() に移行処理を追加する
export const DB_VERSION = 1

/** 端末ごとの設定値（参加者ID など） */
export type MetaRecord = {
  key: string
  value: string
  updatedAt: string
}

export interface AppDB extends DBSchema {
  tasks: {
    key: string
    value: Task
    // null はインデックスに入らないため、byParentId は子だけ、byDeletedAt は削除済みだけを引ける
    indexes: { byParentId: string; byDeletedAt: string }
  }
  taskActivities: {
    key: string
    value: TaskActivity
    indexes: { byTaskId: string }
  }
  praiseRecords: {
    key: string
    value: PraiseRecord
    // 一意: 同じタスクの褒め記録は 1 件まで
    indexes: { byTaskId: string }
  }
  calendarEvents: {
    key: string
    value: CalendarEvent
    indexes: { byDeletedAt: string }
  }
  meta: {
    key: string
    value: MetaRecord
  }
}

export type AppDatabase = IDBPDatabase<AppDB>

let dbPromise: Promise<AppDatabase> | null = null

/** DB への接続を返す（初回だけ開く） */
export function getDb(): Promise<AppDatabase> {
  if (!dbPromise) {
    dbPromise = openDB<AppDB>(DB_NAME, DB_VERSION, {
      upgrade(db, oldVersion) {
        if (oldVersion < 1) {
          const tasks = db.createObjectStore('tasks', { keyPath: 'id' })
          tasks.createIndex('byParentId', 'parentId')
          tasks.createIndex('byDeletedAt', 'deletedAt')

          const activities = db.createObjectStore('taskActivities', {
            keyPath: 'id',
          })
          activities.createIndex('byTaskId', 'taskId')

          const praise = db.createObjectStore('praiseRecords', {
            keyPath: 'id',
          })
          praise.createIndex('byTaskId', 'taskId', { unique: true })

          const events = db.createObjectStore('calendarEvents', {
            keyPath: 'id',
          })
          events.createIndex('byDeletedAt', 'deletedAt')

          db.createObjectStore('meta', { keyPath: 'key' })
        }
      },
      blocking() {
        // 別のタブが新しいバージョンで開こうとしているため、この接続を閉じて譲る
        void closeDb()
      },
      terminated() {
        // ブラウザに接続を切られた場合は、次回の getDb() で開き直す
        dbPromise = null
      },
    }).catch((error: unknown) => {
      dbPromise = null
      throw error
    })
  }
  return dbPromise
}

export type AppStoreName = StoreNames<AppDB>
export type WriteTransaction = IDBPTransaction<
  AppDB,
  AppStoreName[],
  'readwrite'
>

/**
 * 書き込みを 1 つのトランザクションにまとめて実行する。
 * work の途中で例外が出たらトランザクションを中止し、何も書き込まない。
 * 注意: work の中では IndexedDB 以外の非同期処理（fetch など）を待たないこと
 * （待つとトランザクションが自動で終了してしまう）。
 */
export async function runWriteTransaction<T>(
  storeNames: AppStoreName[],
  work: (tx: WriteTransaction) => Promise<T>,
): Promise<T> {
  const db = await getDb()
  const tx = db.transaction(storeNames, 'readwrite')
  try {
    const result = await work(tx)
    await tx.done
    return result
  } catch (error) {
    // 中止したトランザクションの tx.done は失敗するため、未処理のエラーにならないよう受け止める
    tx.done.catch(() => undefined)
    try {
      tx.abort()
    } catch {
      // すでに終了・中止している
    }
    throw error
  }
}

/** 接続を閉じる（別タブのバージョン更新に譲るとき・テストで DB を作り直すとき） */
export async function closeDb(): Promise<void> {
  const pending = dbPromise
  dbPromise = null
  if (!pending) return
  try {
    const db = await pending
    db.close()
  } catch {
    // 開けなかった場合は閉じるものが無い
  }
}
