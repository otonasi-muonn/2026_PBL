import type { CalendarEvent } from '../types/calendarEvent'
import type { PraiseRecord, PraiseTone } from '../types/praise'
import type { Task } from '../types/task'
import { DEFAULT_PRAISE_TONE } from './api'
import { listCalendarEvents } from './calendarEventRepository'
import { onDataChanged } from './dataEvents'
import { getParticipantId } from './participant'
import { listPraiseRecords } from './praiseRepository'
import { getPraiseTone } from './praiseTone'
import { getRsesAnsweredAt } from './rsesAnswered'
import { initializeAppData } from './startup'
import { listTasks } from './taskRepository'
import type { UserProfile } from './userProfile'
import { DEFAULT_USER_PROFILE, getUserProfile } from './userProfile'

// 画面に渡すデータのストア。データの原本は IndexedDB で、ここは読み出した結果を持つだけ。
// リポジトリが変更を通知（lib/dataEvents.ts）するたびに IndexedDB から読み直し、
// 購読している画面（hooks/useAppData.ts）を更新する。

export type AppDataStatus = 'loading' | 'ready' | 'error'

export type AppDataSnapshot = {
  status: AppDataStatus
  /** 論理削除されていないタスク（親・子とも） */
  tasks: Task[]
  /** 論理削除されていない私的な予定（タスクとは別。今週の予定で追加し、カレンダーに表示する） */
  calendarEvents: CalendarEvent[]
  praiseRecords: PraiseRecord[]
  praiseTone: PraiseTone
  userProfile: UserProfile
  participantId: string | null
  /** RSES-J アンケートの初回回答日時（未回答なら null） */
  rsesAnsweredAt: string | null
  /** 読み込みに失敗したときの画面表示用メッセージ */
  errorMessage: string | null
}

/** ストアが使う読み込み処理（テストで差し替えられるようにしている） */
export type AppDataSource = {
  initialize: () => Promise<void>
  loadTasks: () => Promise<Task[]>
  loadCalendarEvents?: () => Promise<CalendarEvent[]>
  loadPraiseRecords: () => Promise<PraiseRecord[]>
  loadPraiseTone?: () => Promise<PraiseTone>
  loadUserProfile?: () => Promise<UserProfile>
  loadParticipantId: () => Promise<string | null>
  loadRsesAnsweredAt?: () => Promise<string | null>
  subscribeChanges: (listener: () => void) => () => void
}

const defaultSource: AppDataSource = {
  initialize: initializeAppData,
  loadTasks: listTasks,
  loadCalendarEvents: listCalendarEvents,
  loadPraiseRecords: listPraiseRecords,
  loadPraiseTone: getPraiseTone,
  loadUserProfile: getUserProfile,
  loadParticipantId: getParticipantId,
  loadRsesAnsweredAt: getRsesAnsweredAt,
  subscribeChanges: onDataChanged,
}

const INITIAL_SNAPSHOT: AppDataSnapshot = {
  status: 'loading',
  tasks: [],
  calendarEvents: [],
  praiseRecords: [],
  praiseTone: DEFAULT_PRAISE_TONE,
  userProfile: DEFAULT_USER_PROFILE,
  participantId: null,
  rsesAnsweredAt: null,
  errorMessage: null,
}

export function createAppDataStore(source: AppDataSource = defaultSource) {
  let snapshot = INITIAL_SNAPSHOT
  const listeners = new Set<() => void>()
  let unsubscribeChanges: (() => void) | null = null
  let initialization: Promise<void> | null = null
  // 後から始まった読み込みの結果を、先に始まった古い読み込みで上書きしないための番号
  let latestLoad = 0

  function setSnapshot(next: AppDataSnapshot) {
    snapshot = next
    for (const listener of [...listeners]) listener()
  }

  async function reload(): Promise<void> {
    const loadId = ++latestLoad
    try {
      initialization ??= source.initialize()
      await initialization
      const [
        tasks,
        calendarEvents,
        praiseRecords,
        participantId,
        praiseTone,
        userProfile,
        rsesAnsweredAt,
      ] = await Promise.all([
        source.loadTasks(),
        source.loadCalendarEvents
          ? source.loadCalendarEvents()
          : Promise.resolve([]),
        source.loadPraiseRecords(),
        source.loadParticipantId(),
        source.loadPraiseTone
          ? source.loadPraiseTone()
          : Promise.resolve(DEFAULT_PRAISE_TONE),
        source.loadUserProfile
          ? source.loadUserProfile()
          : Promise.resolve(DEFAULT_USER_PROFILE),
        source.loadRsesAnsweredAt
          ? source.loadRsesAnsweredAt()
          : Promise.resolve(null),
      ])
      if (loadId !== latestLoad) return
      setSnapshot({
        status: 'ready',
        tasks,
        calendarEvents,
        praiseRecords,
        praiseTone,
        userProfile,
        participantId,
        rsesAnsweredAt,
        errorMessage: null,
      })
    } catch (error) {
      console.error('データの読み込みに失敗しました', error)
      initialization = null // 次の読み込みで初期化からやり直す
      if (loadId !== latestLoad) return
      setSnapshot({
        ...snapshot,
        status: 'error',
        errorMessage:
          'データを読み込めませんでした。ブラウザの保存データが使えない設定（プライベートモードなど）になっていないか確認し、ページを再読み込みしてください。',
      })
    }
  }

  /** useSyncExternalStore に渡す。最初の購読者が来たら読み込みと変更の受け取りを始める */
  function subscribe(listener: () => void): () => void {
    listeners.add(listener)
    if (listeners.size === 1) {
      unsubscribeChanges = source.subscribeChanges(() => {
        void reload()
      })
      void reload()
    }
    return () => {
      listeners.delete(listener)
      if (listeners.size === 0) {
        unsubscribeChanges?.()
        unsubscribeChanges = null
      }
    }
  }

  function getSnapshot(): AppDataSnapshot {
    return snapshot
  }

  return { subscribe, getSnapshot, reload }
}

export type AppDataStore = ReturnType<typeof createAppDataStore>

/** アプリ全体で 1 つのストア */
export const appDataStore = createAppDataStore()
