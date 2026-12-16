import type { ChangeEvent } from 'react'
import { useEffect, useState } from 'react'
import { useAppData } from '../hooks/useAppData'
import { useToday } from '../hooks/useToday'
import {
  summarizeMonthlyAchievements,
  summarizeWeeklyAchievements,
} from '../lib/achievement'
import { DataOperationError, toUserMessage } from '../lib/dataErrors'
import { diffInDays, isoToLocalDate, localDateToDate } from '../lib/dateUtils'
import { downloadTextFile } from '../lib/download'
import { ratePraiseRecord } from '../lib/praiseRepository'
import {
  PRAISE_RATING_CAPTION,
  PRAISE_RATING_OPTIONS,
} from '../lib/praiseRatings'
import { PRAISE_TONE_OPTIONS, setPraiseTone } from '../lib/praiseTone'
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
import type { UserProfile } from '../lib/userProfile'
import {
  imageFileToAvatarDataUrl,
  PRESET_AVATAR_OPTIONS,
  resolveAvatarDisplay,
  saveUserProfile,
  USER_NAME_MAX_LENGTH,
} from '../lib/userProfile'
import type { PraiseRating, PraiseTone } from '../types/praise'
import './MyPage.css'

// マイページ。褒め言葉の口調設定と振り返り、週・月別の達成量の積み重ね、
// 完了したタスク一覧、研究用データの書き出しを表示する。

const RECENT_PRAISE_LIMIT = 5
const HISTORY_LIMIT = 10

type StatsPeriod = 'week' | 'month'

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

function shouldShowMonthTick(day: number, totalDays: number): boolean {
  return (
    day === 1 ||
    day === 5 ||
    day === 10 ||
    day === 15 ||
    day === 20 ||
    day === 25 ||
    day === totalDays
  )
}

function barHeightPercent(completedCount: number, scaleMax: number): number {
  if (completedCount === 0) return 0
  return Math.max(18, Math.round((completedCount / scaleMax) * 100))
}

export default function MyPage() {
  const {
    status,
    tasks,
    praiseRecords,
    praiseTone,
    userProfile,
    participantId,
    errorMessage,
  } = useAppData()
  const today = useToday()

  const [period, setPeriod] = useState<StatsPeriod>('week')
  const [statsMonth, setStatsMonth] = useState(() => {
    const d = localDateToDate(today)
    return new Date(d.getFullYear(), d.getMonth(), 1)
  })
  const [profileDraft, setProfileDraft] = useState<UserProfile | null>(null)
  const [savingProfile, setSavingProfile] = useState(false)
  const [profileSaved, setProfileSaved] = useState(false)
  const [savingTone, setSavingTone] = useState(false)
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

  const recentPraise = [...praiseRecords]
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, RECENT_PRAISE_LIMIT)
  const completedTasks = tasks
    .filter((task) => task.completedAt !== null)
    .sort((a, b) => ((a.completedAt ?? '') < (b.completedAt ?? '') ? 1 : -1))
    .slice(0, HISTORY_LIMIT)

  const weeklySummary = summarizeWeeklyAchievements(tasks, today)
  const monthlySummary = summarizeMonthlyAchievements(
    tasks,
    statsMonth.getFullYear(),
    statsMonth.getMonth(),
    today,
  )
  const activeSummary = period === 'week' ? weeklySummary : monthlySummary
  const chartScaleMax = Math.max(activeSummary.maxCount, 3)
  const currentAvatar = resolveAvatarDisplay(profileDraft ?? userProfile)
  const draftInitial =
    [...(profileDraft?.name ?? userProfile.name).trim()][0] ?? 'サ'

  const handleAvatarFileChange = async (
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !profileDraft) return
    setActionError(null)
    try {
      const dataUrl = await imageFileToAvatarDataUrl(file)
      setProfileDraft((current) =>
        current ? { ...current, icon: dataUrl } : current,
      )
    } catch (error) {
      setActionError(toUserMessage(error))
    }
  }

  const submitProfile = async () => {
    if (!profileDraft || !profileDraft.name.trim() || savingProfile) return
    setSavingProfile(true)
    setActionError(null)
    try {
      await saveUserProfile(profileDraft)
      setProfileDraft(null)
      setProfileSaved(true)
    } catch (error) {
      setActionError(toUserMessage(error))
    } finally {
      setSavingProfile(false)
    }
  }

  const changeTone = async (tone: PraiseTone) => {
    if (tone === praiseTone || savingTone) return
    setSavingTone(true)
    setActionError(null)
    try {
      await setPraiseTone(tone)
    } catch (error) {
      setActionError(toUserMessage(error))
    } finally {
      setSavingTone(false)
    }
  }

  const rate = async (id: string, rating: PraiseRating) => {
    setActionError(null)
    try {
      await ratePraiseRecord(id, rating)
    } catch (error) {
      if (error instanceof DataOperationError && error.code === 'not_found') {
        return
      }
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
      setExportPreview(null)
    } catch (error) {
      setActionError(toUserMessage(error))
    }
  }

  return (
    <main className="page my-page">
      <header className="page-header">
        <h1>マイページ</h1>
        <p className="page-lead">
          これまでの積み重ねの振り返りや、プロフィール・褒め言葉の口調の設定ができます。
        </p>
      </header>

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
        className="ui-box my-page-section my-page-profile-section"
        aria-labelledby="my-page-profile-heading"
      >
        {profileDraft === null ? (
          <div className="my-page-profile-bar">
            <div className="my-page-profile-summary">
              <span className="my-page-avatar" aria-hidden="true">
                {currentAvatar.kind === 'image' ? (
                  <img
                    src={currentAvatar.src}
                    alt=""
                    className="my-page-avatar-img"
                  />
                ) : (
                  currentAvatar.text
                )}
              </span>
              <div className="my-page-profile-meta">
                <h2
                  id="my-page-profile-heading"
                  className="my-page-profile-name"
                >
                  {userProfile.name}
                </h2>
                {profileSaved && (
                  <span className="my-page-profile-saved" aria-live="polite">
                    プロフィールを更新しました
                  </span>
                )}
              </div>
            </div>
            <button
              type="button"
              className="ui-button"
              onClick={() => {
                setActionError(null)
                setProfileSaved(false)
                setProfileDraft(userProfile)
              }}
            >
              プロフィールを変更
            </button>
          </div>
        ) : (
          <form
            className="my-page-profile-form"
            onSubmit={(event) => {
              event.preventDefault()
              void submitProfile()
            }}
          >
            <div className="my-page-profile-form-header">
              <span
                className="my-page-avatar my-page-avatar-lg"
                aria-hidden="true"
              >
                {currentAvatar.kind === 'image' ? (
                  <img
                    src={currentAvatar.src}
                    alt=""
                    className="my-page-avatar-img"
                  />
                ) : (
                  currentAvatar.text
                )}
              </span>
              <label className="my-page-profile-field">
                <span
                  id="my-page-profile-heading"
                  className="my-page-profile-label"
                >
                  ユーザー名
                </span>
                <input
                  type="text"
                  className="ui-input my-page-profile-input"
                  value={profileDraft.name}
                  maxLength={USER_NAME_MAX_LENGTH}
                  placeholder="表示する名前を入力"
                  onChange={(event) =>
                    setProfileDraft({
                      ...profileDraft,
                      name: event.target.value,
                    })
                  }
                  autoFocus
                />
              </label>
            </div>

            <div className="my-page-avatar-picker">
              <span className="my-page-profile-label">
                プロフィールアイコン
              </span>
              <div
                className="my-page-avatar-options"
                role="group"
                aria-label="プロフィールアイコンの選択"
              >
                {PRESET_AVATAR_OPTIONS.map((option) => {
                  const selected = profileDraft.icon === option.id
                  return (
                    <button
                      key={option.id}
                      type="button"
                      className="ui-button my-page-avatar-choice"
                      aria-pressed={selected}
                      aria-label={`アイコン: ${option.label}`}
                      title={option.label}
                      onClick={() =>
                        setProfileDraft({ ...profileDraft, icon: option.id })
                      }
                    >
                      <span
                        className="my-page-avatar-choice-icon"
                        aria-hidden="true"
                      >
                        {option.id === 'initial' ? draftInitial : option.symbol}
                      </span>
                      <span className="my-page-avatar-choice-text">
                        {option.label}
                      </span>
                    </button>
                  )
                })}
                <label className="ui-button my-page-avatar-upload">
                  <input
                    type="file"
                    accept="image/*"
                    className="my-page-file-input"
                    onChange={(event) => void handleAvatarFileChange(event)}
                  />
                  画像を選ぶ
                </label>
              </div>
            </div>

            <div className="my-page-actions">
              <button
                type="submit"
                className="ui-button ui-button-strong"
                disabled={!profileDraft.name.trim() || savingProfile}
              >
                保存
              </button>
              <button
                type="button"
                className="ui-button"
                disabled={savingProfile}
                onClick={() => setProfileDraft(null)}
              >
                キャンセル
              </button>
            </div>
          </form>
        )}
      </section>

      <section
        className="ui-box my-page-section"
        aria-labelledby="my-page-stats-heading"
      >
        <div className="my-page-stats-header">
          <h2 id="my-page-stats-heading" className="my-page-heading">
            積み重ねの記録
          </h2>
          <div
            className="my-page-period-switch"
            role="group"
            aria-label="集計期間の切り替え"
          >
            <button
              type="button"
              className="ui-button my-page-period-button"
              aria-pressed={period === 'week'}
              onClick={() => setPeriod('week')}
            >
              週（直近7日）
            </button>
            <button
              type="button"
              className="ui-button my-page-period-button"
              aria-pressed={period === 'month'}
              onClick={() => setPeriod('month')}
            >
              月別
            </button>
          </div>
        </div>

        {period === 'month' && (
          <div className="my-page-month-nav">
            <button
              type="button"
              className="ui-button my-page-month-btn"
              onClick={() =>
                setStatsMonth(
                  (cur) => new Date(cur.getFullYear(), cur.getMonth() - 1, 1),
                )
              }
            >
              前の月
            </button>
            <span className="my-page-month-title" aria-live="polite">
              {statsMonth.getFullYear()}年{statsMonth.getMonth() + 1}月
            </span>
            <button
              type="button"
              className="ui-button my-page-month-btn"
              onClick={() =>
                setStatsMonth(
                  (cur) => new Date(cur.getFullYear(), cur.getMonth() + 1, 1),
                )
              }
            >
              次の月
            </button>
          </div>
        )}

        <div className="my-page-stats-cards">
          <div className="my-page-stat-card">
            <span className="my-page-stat-label">完了できたタスク</span>
            <strong className="my-page-stat-value">
              {activeSummary.totalCompleted}
              <span className="my-page-stat-unit">件</span>
            </strong>
          </div>
          <div className="my-page-stat-card">
            <span className="my-page-stat-label">取り組めた日</span>
            <strong className="my-page-stat-value">
              {activeSummary.activeDays}
              <span className="my-page-stat-unit">日</span>
            </strong>
          </div>
        </div>

        {period === 'week' ? (
          <ul
            className="my-page-week-chart"
            role="list"
            aria-label="直近7日間の日別達成数"
          >
            {weeklySummary.days.map((point) => {
              const heightPercent = barHeightPercent(
                point.completedCount,
                chartScaleMax,
              )
              const [monthDay, weekdayPart] = point.label.split('(')
              const weekday = weekdayPart?.replace(')', '') ?? ''
              return (
                <li
                  key={point.date}
                  className={
                    point.isToday
                      ? 'my-page-week-bar-col today'
                      : 'my-page-week-bar-col'
                  }
                >
                  <span className="my-page-bar-count">
                    {point.completedCount > 0 ? `${point.completedCount}` : ''}
                  </span>
                  <div className="my-page-bar-track" aria-hidden="true">
                    {point.completedCount > 0 ? (
                      <div
                        className="my-page-bar-fill"
                        style={{ height: `${heightPercent}%` }}
                      />
                    ) : (
                      <span className="my-page-bar-rest" />
                    )}
                  </div>
                  <span className="my-page-bar-label">
                    <span>{monthDay}</span>
                    {weekday && (
                      <span className="my-page-bar-weekday">{weekday}</span>
                    )}
                  </span>
                </li>
              )
            })}
          </ul>
        ) : (
          <div className="my-page-month-chart-wrap">
            <ul
              className="my-page-month-chart"
              role="list"
              aria-label={`${statsMonth.getFullYear()}年${statsMonth.getMonth() + 1}月の日別達成数`}
            >
              {monthlySummary.days.map((point) => {
                const heightPercent = barHeightPercent(
                  point.completedCount,
                  chartScaleMax,
                )
                const showTick = shouldShowMonthTick(
                  point.day,
                  monthlySummary.days.length,
                )
                return (
                  <li
                    key={point.date}
                    className={
                      point.isToday
                        ? 'my-page-month-bar-col today'
                        : 'my-page-month-bar-col'
                    }
                    title={`${point.day}日: ${point.completedCount}件完了`}
                    aria-label={`${point.day}日 ${point.completedCount}件完了`}
                  >
                    <div className="my-page-bar-track" aria-hidden="true">
                      {point.completedCount > 0 ? (
                        <div
                          className="my-page-bar-fill"
                          style={{ height: `${heightPercent}%` }}
                        />
                      ) : (
                        <span className="my-page-bar-rest" />
                      )}
                    </div>
                    <span className="my-page-month-tick" aria-hidden="true">
                      {showTick ? point.day : ''}
                    </span>
                  </li>
                )
              })}
            </ul>
          </div>
        )}

        <p className="my-page-caption my-page-stats-note">
          {activeSummary.totalCompleted === 0
            ? 'この期間の完了記録はまだありません。自分のペースで少しずつ積み重ねられます。'
            : '親タスクも小タスクも、完了した一歩ひとつずつが記録されています。'}
        </p>
      </section>

      <section
        className="ui-box my-page-section my-page-praise"
        aria-labelledby="my-page-praise-heading"
      >
        <div className="my-page-tone-box">
          <div className="my-page-tone-header">
            <h2 id="my-page-tone-heading" className="my-page-heading">
              褒め言葉の口調
            </h2>
            <p className="my-page-caption">
              選んだ口調は、次に届く褒め言葉から反映されます。
            </p>
          </div>
          <div
            className="my-page-tone-options"
            role="group"
            aria-labelledby="my-page-tone-heading"
          >
            {PRAISE_TONE_OPTIONS.map((option) => {
              const selected = praiseTone === option.value
              return (
                <button
                  key={option.value}
                  type="button"
                  className="ui-button my-page-tone-card"
                  aria-pressed={selected}
                  disabled={savingTone}
                  onClick={() => void changeTone(option.value)}
                >
                  <span className="my-page-tone-label">{option.label}</span>
                  <span className="my-page-tone-desc">
                    {option.description}
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        <div className="my-page-praise-history">
          <h2 id="my-page-praise-heading" className="my-page-heading">
            最近の褒め言葉
          </h2>
          {recentPraise.length === 0 ? (
            <p className="my-page-caption">
              {status === 'loading'
                ? '読み込み中…'
                : 'まだ褒め言葉はありません。今日のタスクを進めて節目に届くと、ここに記録されていきます。'}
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
          <p className="my-page-caption my-page-praise-note">
            {PRAISE_RATING_CAPTION}
          </p>
        </div>
      </section>

      <section
        className="ui-box my-page-section"
        aria-labelledby="my-page-history-heading"
      >
        <h2 id="my-page-history-heading" className="my-page-heading">
          今までこなせたタスク
        </h2>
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
                <span className="my-page-history-check" aria-hidden="true">
                  ✓
                </span>
                <span className="my-page-task-title">{task.title}</span>
                <span className="ui-pill">
                  {completedDayLabel(task.completedAt ?? '', today)}
                </span>
              </li>
            ))}
          </ul>
        )}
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
            タスク名・説明・褒め言葉の本文などの自由記述（削除したタスクは、日時などの記録だけが含まれます）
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
