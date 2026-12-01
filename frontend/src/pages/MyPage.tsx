import { useEffect, useState } from 'react'
import { useAppData } from '../hooks/useAppData'
import { useToday } from '../hooks/useToday'
import { toUserMessage } from '../lib/dataErrors'
import { diffInDays, isoToLocalDate } from '../lib/dateUtils'
import { downloadTextFile } from '../lib/download'
import { ratePraiseRecord } from '../lib/praiseRepository'
import {
  PRAISE_RATING_CAPTION,
  PRAISE_RATING_OPTIONS,
} from '../lib/praiseRatings'
import type { ResearchExport } from '../lib/researchExport'
import {
  collectResearchExport,
  researchExportFileName,
  serializeResearchExport,
} from '../lib/researchExport'
import type { StoragePersistenceStatus } from '../lib/storagePersistence'
import {
  getStoragePersistenceStatus,
  requestStoragePersistence,
} from '../lib/storagePersistence'
import { purgeAllDeletedDataNow } from '../lib/taskRepository'
import type { PraiseRating } from '../types/praise'
import './MyPage.css'

// マイページ。褒め言葉の記録と評価、完了したタスク、研究用データの書き出しを表示する。

const RECENT_PRAISE_LIMIT = 5
const HISTORY_LIMIT = 10

const PERSISTENCE_LABELS: Record<StoragePersistenceStatus, string> = {
  persisted: '保持が認められています（ブラウザが自動で消すことはありません）。',
  not_persisted:
    '保持は認められていません。ブラウザが保存データを消す場合があるため、定期的に書き出してください。',
  unsupported:
    'このブラウザ（または接続方法）では保持を依頼できません。定期的に書き出してください。',
}

/** 完了日の表示（今日・昨日・N日前） */
function completedDayLabel(completedAt: string, today: string): string {
  const days = diffInDays(today, isoToLocalDate(completedAt))
  if (days <= 0) return '今日'
  if (days === 1) return '昨日'
  return `${days}日前`
}

export default function MyPage() {
  const { status, tasks, praiseRecords, participantId, errorMessage } =
    useAppData()
  const [memo, setMemo] = useState('')
  const [actionError, setActionError] = useState<string | null>(null)
  const [exportPreview, setExportPreview] = useState<ResearchExport | null>(
    null,
  )
  const [preparingExport, setPreparingExport] = useState(false)
  const [persistence, setPersistence] =
    useState<StoragePersistenceStatus | null>(null)
  const [confirmingPurge, setConfirmingPurge] = useState(false)
  const [purgeMessage, setPurgeMessage] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void getStoragePersistenceStatus().then((result) => {
      if (active) setPersistence(result)
    })
    return () => {
      active = false
    }
  }, [])

  const today = useToday()
  const recentPraise = [...praiseRecords]
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, RECENT_PRAISE_LIMIT)
  const completedTasks = tasks
    .filter((task) => task.completedAt !== null)
    .sort((a, b) => ((a.completedAt ?? '') < (b.completedAt ?? '') ? 1 : -1))
    .slice(0, HISTORY_LIMIT)

  const rate = async (id: string, rating: PraiseRating) => {
    setActionError(null)
    try {
      await ratePraiseRecord(id, rating)
    } catch (error) {
      setActionError(toUserMessage(error))
    }
  }

  const prepareExport = async () => {
    setPreparingExport(true)
    setActionError(null)
    try {
      setExportPreview(
        await collectResearchExport({ appMode: import.meta.env.MODE }),
      )
    } catch (error) {
      setActionError(toUserMessage(error))
    } finally {
      setPreparingExport(false)
    }
  }

  const download = () => {
    if (!exportPreview) return
    downloadTextFile(
      researchExportFileName(exportPreview),
      serializeResearchExport(exportPreview),
    )
  }

  const requestPersistence = async () => {
    setPersistence(await requestStoragePersistence())
  }

  const purgeDeleted = async () => {
    setConfirmingPurge(false)
    setActionError(null)
    setPurgeMessage(null)
    try {
      const result = await purgeAllDeletedDataNow()
      setPurgeMessage(
        result.tasks === 0
          ? '削除したタスクはありませんでした。'
          : `削除したタスク${result.tasks}件を、関連する記録とともに完全に消去しました。`,
      )
      setExportPreview(null) // 書き出す内容が変わったため、確認し直してもらう
    } catch (error) {
      setActionError(toUserMessage(error))
    }
  }

  return (
    <main className="page my-page">
      <h1>マイページ</h1>
      <p className="ui-note">
        褒め言葉・完了したタスクは、この端末のブラウザに保存されたデータを表示しています。ユーザー名は仮の表示です。
      </p>
      <div className="my-page-profile">
        <span className="my-page-avatar" aria-hidden="true">
          サ
        </span>
        <span className="ui-box my-page-name">サンプルユーザー</span>
        <span className="my-page-caption">（仮のユーザー情報）</span>
      </div>

      {actionError && (
        <p className="my-page-error" role="alert">
          {actionError}
        </p>
      )}
      {status === 'error' && (
        <p className="my-page-error" role="alert">
          {errorMessage}
        </p>
      )}

      <section
        className="ui-box my-page-section my-page-praise"
        aria-labelledby="my-page-praise-heading"
      >
        <h2 id="my-page-praise-heading" className="my-page-heading">
          最近の褒め言葉
        </h2>
        {recentPraise.length === 0 ? (
          <p className="my-page-caption">
            {status === 'loading'
              ? '読み込み中…'
              : 'まだ褒め言葉はありません。今日のタスクを完了すると、節目で褒め言葉が表示されます。'}
          </p>
        ) : (
          <ul className="my-page-praise-list" role="list">
            {recentPraise.map((record) => (
              <li key={record.id} className="my-page-praise-item">
                <p className="my-page-praise-task">
                  「{record.taskTitleSnapshot}」
                </p>
                <p className="my-page-praise-text">{record.message}</p>
                <div
                  className="my-page-rating-group"
                  role="group"
                  aria-label={`「${record.taskTitleSnapshot}」の褒め言葉の評価`}
                >
                  {PRAISE_RATING_OPTIONS.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      className="ui-button my-page-rating-button"
                      aria-pressed={record.rating === option.value}
                      onClick={() => void rate(record.id, option.value)}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="my-page-caption">{PRAISE_RATING_CAPTION}</p>
      </section>

      <section
        className="ui-box my-page-section"
        aria-labelledby="my-page-history-heading"
      >
        <h2 id="my-page-history-heading" className="my-page-heading">
          今までこなせたタスク
        </h2>
        <div className="ui-box">
          {completedTasks.length === 0 ? (
            <p className="my-page-caption">
              {status === 'loading'
                ? '読み込み中…'
                : 'まだ完了したタスクはありません。'}
            </p>
          ) : (
            <ul className="my-page-history" role="list">
              {completedTasks.map((task) => (
                <li key={task.id} className="my-page-history-row">
                  <span className="my-page-task-title">{task.title}</span>
                  <span className="ui-pill">
                    {completedDayLabel(task.completedAt ?? '', today)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="my-page-section">
        <h2 id="my-page-memo-heading" className="my-page-heading">
          振り返りメモ（任意）
        </h2>
        <textarea
          className="ui-input my-page-memo"
          rows={4}
          aria-labelledby="my-page-memo-heading"
          placeholder="今日取り組めたことや、気づいたことを自由に書けます。"
          value={memo}
          onChange={(event) => setMemo(event.target.value)}
        />
        <p className="my-page-caption">入力した内容は保存されません。</p>
      </section>

      <section
        className="ui-box my-page-section my-page-research"
        aria-labelledby="my-page-research-heading"
      >
        <h2 id="my-page-research-heading" className="my-page-heading">
          研究用データの書き出し
        </h2>
        <p className="my-page-research-text">
          評価実験に提出するためのデータを、JSON
          ファイルとしてダウンロードできます。自動では送信されません。ダウンロードしたファイルは、研究の案内に従ってご自身で提出してください。
        </p>
        <dl className="my-page-research-facts">
          <dt>参加者ID</dt>
          <dd>{participantId ?? '（読み込み中）'}</dd>
          <dt>含まれる情報</dt>
          <dd>
            タスクの作成・完了・再開・削除の日時と予定日・締切、親子関係、AI分割で作ったかどうか、褒め言葉への評価、日ごとの件数
          </dd>
          <dt>含まれない情報</dt>
          <dd>
            タスク名・説明・褒め言葉の本文・振り返りメモなどの文章（削除したタスクは、日時などの記録だけが含まれます）
          </dd>
        </dl>
        <p className="my-page-caption">
          参加者IDはランダムな値ですが、日時の記録などから個人が推測される可能性はあります。
        </p>
        <div className="my-page-actions">
          <button
            type="button"
            className="ui-button ui-button-strong"
            disabled={preparingExport || status !== 'ready'}
            onClick={() => void prepareExport()}
          >
            {exportPreview ? '内容を確認し直す' : '書き出す内容を確認する'}
          </button>
        </div>

        {exportPreview && (
          <div className="my-page-export-preview" aria-live="polite">
            <h3 className="my-page-subheading">書き出す内容</h3>
            <ul className="my-page-export-summary">
              <li>
                タスク: {exportPreview.totals.tasks}件（うち削除済み{' '}
                {exportPreview.totals.deletedTasks}件、AI分割{' '}
                {exportPreview.totals.aiSplitTasks}件）
              </li>
              <li>
                完了: 記録 {exportPreview.totals.completionEvents}件・再開{' '}
                {exportPreview.totals.reopenEvents}件
              </li>
              <li>
                褒め言葉: {exportPreview.totals.praiseRecords}件（評価済み{' '}
                {exportPreview.totals.praiseRecords -
                  exportPreview.totals.praiseRatings.unrated}
                件）
              </li>
              <li>
                出力日時:{' '}
                {new Date(exportPreview.exportedAt).toLocaleString('ja-JP')}
              </li>
            </ul>
            <details className="my-page-json-details">
              <summary>JSON の中身を表示する</summary>
              <pre className="my-page-json-preview">
                {serializeResearchExport(exportPreview)}
              </pre>
            </details>
            <div className="my-page-actions">
              <button
                type="button"
                className="ui-button ui-button-strong"
                onClick={download}
              >
                JSON ファイルをダウンロード
              </button>
            </div>
          </div>
        )}

        <h3 className="my-page-subheading">保存データの保持</h3>
        <p className="my-page-research-text">
          {persistence === null ? '確認中…' : PERSISTENCE_LABELS[persistence]}
        </p>
        {persistence === 'not_persisted' && (
          <div className="my-page-actions">
            <button
              type="button"
              className="ui-button"
              onClick={() => void requestPersistence()}
            >
              ブラウザに保持を依頼する
            </button>
          </div>
        )}

        <h3 className="my-page-subheading">削除したタスクの完全消去</h3>
        <p className="my-page-research-text">
          削除したタスクは、研究データを守るため90日間この端末に残り、その後自動で消去されます。今すぐ完全に消去することもできます（研究用データからも消えます）。
        </p>
        <div className="my-page-actions">
          {confirmingPurge ? (
            <>
              <span className="my-page-caption">
                削除したタスクを完全に消去しますか？ 元に戻せません。
              </span>
              <button
                type="button"
                className="ui-button"
                onClick={() => void purgeDeleted()}
              >
                消去する
              </button>
              <button
                type="button"
                className="ui-button"
                onClick={() => setConfirmingPurge(false)}
              >
                キャンセル
              </button>
            </>
          ) : (
            <button
              type="button"
              className="ui-button"
              onClick={() => {
                setPurgeMessage(null)
                setConfirmingPurge(true)
              }}
            >
              削除したタスクを完全に消去する
            </button>
          )}
        </div>
        {purgeMessage && (
          <p className="my-page-caption" aria-live="polite">
            {purgeMessage}
          </p>
        )}
      </section>
    </main>
  )
}
