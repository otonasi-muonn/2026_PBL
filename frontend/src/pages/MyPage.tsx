import type { ChangeEvent } from 'react'
import { useEffect, useState } from 'react'
import Avatar from '../components/Avatar'
import Icon from '../components/Icon'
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
  saveUserProfile,
  USER_NAME_MAX_LENGTH,
} from '../lib/userProfile'
import type { PraiseRating, PraiseTone } from '../types/praise'
import type { Page } from '../types'
import './MyPage.css'

// マイページ。プロフィール、週・月別の積み重ね、最近完了したタスク、褒め言葉の口調と振り返り、
// 研究への参加（アンケートへの導線・研究用データの書き出し）、この端末のデータの管理を表示する。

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

type MyPageProps = {
  onNavigate: (page: Page) => void
}

export default function MyPage({ onNavigate }: MyPageProps) {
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
  const selectedTone = PRAISE_TONE_OPTIONS.find(
    (option) => option.value === praiseTone,
  )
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
      <h1 className="ui-visually-hidden">マイページ</h1>

      {actionError && (
        <p className="ui-error" role="alert">
          {actionError}
        </p>
      )}
      {status === 'error' && (
        <p className="ui-error" role="alert">
          {errorMessage}
        </p>
      )}

      <section aria-label="プロフィール">
        {profileDraft === null ? (
          <>
            <button
              type="button"
              className="my-page-profile-button"
              onClick={() => {
                setActionError(null)
                setProfileSaved(false)
                setProfileDraft(userProfile)
              }}
            >
              <Avatar profile={userProfile} className="my-page-avatar" />
              <span className="my-page-profile-name">{userProfile.name}</span>
              <span className="my-page-profile-edit">
                <Icon name="edit" />
                <span>
                  <span className="ui-visually-hidden">プロフィールを</span>
                  編集
                </span>
              </span>
            </button>
            {profileSaved && (
              <p className="my-page-profile-saved" aria-live="polite">
                プロフィールを更新しました
              </p>
            )}
          </>
        ) : (
          <form
            className="my-page-profile-form"
            onSubmit={(event) => {
              event.preventDefault()
              void submitProfile()
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !savingProfile) {
                setProfileDraft(null)
              }
            }}
          >
            <div className="my-page-profile-form-header">
              <Avatar profile={profileDraft} className="my-page-avatar" />
              <label className="my-page-field">
                <span className="my-page-field-label">ユーザー名</span>
                <input
                  type="text"
                  className="ui-input"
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

            <div className="my-page-field">
              <span className="my-page-field-label" id="my-page-icon-label">
                アイコン
              </span>
              <div
                className="my-page-avatar-options"
                role="group"
                aria-labelledby="my-page-icon-label"
              >
                {PRESET_AVATAR_OPTIONS.map((option) => {
                  const selected = profileDraft.icon === option.id
                  return (
                    <button
                      key={option.id}
                      type="button"
                      className="my-page-avatar-choice"
                      aria-pressed={selected}
                      aria-label={option.label}
                      title={option.label}
                      onClick={() =>
                        setProfileDraft({ ...profileDraft, icon: option.id })
                      }
                    >
                      <span aria-hidden="true">
                        {option.id === 'initial' ? draftInitial : option.symbol}
                      </span>
                    </button>
                  )
                })}
                <label
                  className={
                    profileDraft.icon.startsWith('data:image/')
                      ? 'my-page-avatar-upload is-selected'
                      : 'my-page-avatar-upload'
                  }
                >
                  <input
                    type="file"
                    accept="image/*"
                    className="ui-visually-hidden"
                    onChange={(event) => void handleAvatarFileChange(event)}
                  />
                  画像を選ぶ
                </label>
              </div>
            </div>

            <div className="ui-actions">
              <button
                type="submit"
                className="ui-button ui-button-strong"
                disabled={!profileDraft.name.trim() || savingProfile}
              >
                保存
              </button>
              <button
                type="button"
                className="ui-text-button"
                disabled={savingProfile}
                onClick={() => setProfileDraft(null)}
              >
                キャンセル
              </button>
            </div>
          </form>
        )}
      </section>

      <section className="ui-section" aria-labelledby="my-page-stats-heading">
        <div className="my-page-section-header">
          <h2 id="my-page-stats-heading" className="ui-section-title">
            積み重ね
          </h2>
          <div className="ui-segmented" role="group" aria-label="集計する期間">
            <button
              type="button"
              aria-pressed={period === 'week'}
              onClick={() => setPeriod('week')}
            >
              直近7日
            </button>
            <button
              type="button"
              aria-pressed={period === 'month'}
              onClick={() => setPeriod('month')}
            >
              月ごと
            </button>
          </div>
        </div>

        {period === 'month' && (
          <div className="my-page-month-nav">
            <button
              type="button"
              className="ui-icon-button"
              aria-label="前の月"
              title="前の月"
              onClick={() =>
                setStatsMonth(
                  (cur) => new Date(cur.getFullYear(), cur.getMonth() - 1, 1),
                )
              }
            >
              <Icon name="chevronLeft" />
            </button>
            <span className="my-page-month-title" aria-live="polite">
              {statsMonth.getFullYear()}年{statsMonth.getMonth() + 1}月
            </span>
            <button
              type="button"
              className="ui-icon-button"
              aria-label="次の月"
              title="次の月"
              onClick={() =>
                setStatsMonth(
                  (cur) => new Date(cur.getFullYear(), cur.getMonth() + 1, 1),
                )
              }
            >
              <Icon name="chevronRight" />
            </button>
          </div>
        )}

        <dl className="my-page-stats">
          <div className="my-page-stat">
            <dt>完了できたタスク</dt>
            <dd>
              <strong>{activeSummary.totalCompleted}</strong>件
            </dd>
          </div>
          <div className="my-page-stat">
            <dt>取り組めた日</dt>
            <dd>
              <strong>{activeSummary.activeDays}</strong>日
            </dd>
          </div>
        </dl>

        {period === 'week' ? (
          <ul
            className="my-page-week-chart"
            aria-label="直近7日間の日別の完了数"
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
                  aria-label={`${point.label} ${point.completedCount}件完了`}
                >
                  <span className="my-page-bar-count" aria-hidden="true">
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
                  <span className="my-page-bar-label" aria-hidden="true">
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
          <ul
            className="my-page-month-chart"
            aria-label={`${statsMonth.getFullYear()}年${statsMonth.getMonth() + 1}月の日別の完了数`}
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
        )}

        <p className="ui-meta my-page-stats-note">
          {activeSummary.totalCompleted === 0
            ? 'この期間の完了はまだありません。自分のペースで少しずつ積み重ねられます。'
            : '親タスクも小タスクも、完了した一歩ひとつずつが記録されています。'}
        </p>
      </section>

      <section className="ui-section" aria-labelledby="my-page-history-heading">
        <h2 id="my-page-history-heading" className="ui-section-title">
          最近できたこと
        </h2>
        {completedTasks.length === 0 ? (
          <p className="ui-empty">
            {status === 'loading'
              ? '読み込み中…'
              : 'タスクを完了すると、ここに並びます。'}
          </p>
        ) : (
          <ul className="ui-list">
            {completedTasks.map((task) => (
              <li key={task.id} className="my-page-history-row">
                <span className="my-page-history-check" aria-hidden="true">
                  <Icon name="check" />
                </span>
                <span className="my-page-history-title">{task.title}</span>
                <span className="my-page-history-day">
                  {completedDayLabel(task.completedAt ?? '', today)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="ui-section" aria-labelledby="my-page-praise-heading">
        <h2 id="my-page-praise-heading" className="ui-section-title">
          褒め言葉
        </h2>

        <div className="my-page-tone">
          <span className="my-page-field-label" id="my-page-tone-label">
            口調
          </span>
          <div
            className="ui-segmented"
            role="group"
            aria-labelledby="my-page-tone-label"
          >
            {PRAISE_TONE_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={praiseTone === option.value}
                disabled={savingTone}
                onClick={() => void changeTone(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
          <p className="ui-meta my-page-tone-desc">
            {selectedTone ? `${selectedTone.description}。` : ''}
            次に届く褒め言葉から変わります。
          </p>
        </div>

        <h3 className="my-page-subheading">最近届いた褒め言葉</h3>
        {recentPraise.length === 0 ? (
          <p className="ui-empty">
            {status === 'loading'
              ? '読み込み中…'
              : '今日のタスクを進めて節目に届くと、ここに残ります。'}
          </p>
        ) : (
          <ul className="ui-list my-page-praise-list">
            {recentPraise.map((record) => (
              <li key={record.id} className="my-page-praise-item">
                <p className="my-page-praise-text">{record.message}</p>
                <div className="my-page-praise-footer">
                  <span className="ui-meta">
                    「{record.taskTitleSnapshot}」
                  </span>
                  <div
                    className="ui-segmented my-page-rating"
                    role="group"
                    aria-label={`「${record.taskTitleSnapshot}」の褒め言葉の評価`}
                  >
                    {PRAISE_RATING_OPTIONS.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={record.rating === option.value}
                        onClick={() => void rate(record.id, option.value)}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="ui-meta">{PRAISE_RATING_CAPTION}</p>
      </section>

      <section
        className="ui-section my-page-research"
        aria-labelledby="my-page-research-heading"
      >
        <h2 id="my-page-research-heading" className="ui-section-title">
          研究への参加
        </h2>

        <div className="my-page-block">
          <h3 className="my-page-subheading">アンケート</h3>
          <p className="my-page-text">
            研究のためのアンケートです。回答は任意で、回答しなくてもアプリは使えます。
          </p>
          <button
            type="button"
            className="ui-button"
            onClick={() => onNavigate('rses')}
          >
            アンケートに回答する
            <Icon name="arrowRight" />
          </button>
        </div>

        <div className="my-page-block">
          <h3 className="my-page-subheading">研究用データの書き出し</h3>
          <p className="my-page-text">
            評価実験に提出するためのデータを、JSON
            ファイルとしてダウンロードできます。自動では送信されません。ダウンロードしたファイルは、研究の案内に従ってご自身で提出してください。
          </p>
          <dl className="my-page-research-facts">
            <dt>参加者ID</dt>
            <dd>{participantId ?? '（読み込み中）'}</dd>
            <dt>含まれる情報</dt>
            <dd>
              タスクの作成・完了・再開・削除の日時と予定日・締切、親子関係、AIで分けたかどうか、褒め言葉への評価、日ごとの件数
            </dd>
            <dt>含まれない情報</dt>
            <dd>
              タスク名・説明・褒め言葉の本文などの自由記述（削除したタスクは、日時などの記録だけが含まれます）
            </dd>
          </dl>
          <p className="ui-meta">
            参加者IDはランダムな値ですが、日時の記録などから個人が推測される可能性はあります。
          </p>
          <div className="ui-actions my-page-actions">
            <button
              type="button"
              className="ui-button"
              disabled={preparingExport || status !== 'ready'}
              onClick={() => void prepareExport()}
            >
              {exportPreview ? '内容を確認し直す' : '書き出す内容を確認する'}
            </button>
          </div>

          {exportPreview && (
            <div className="my-page-export-preview" aria-live="polite">
              <h4 className="my-page-minor-heading">書き出す内容</h4>
              <ul className="my-page-export-summary">
                <li>
                  タスク: {exportPreview.totals.tasks}件（うち削除済み{' '}
                  {exportPreview.totals.deletedTasks}件、AIで分けたもの{' '}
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
              <div className="ui-actions">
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
        </div>
      </section>

      <section className="ui-section" aria-labelledby="my-page-device-heading">
        <h2 id="my-page-device-heading" className="ui-section-title">
          この端末のデータ
        </h2>

        <div className="my-page-block">
          <h3 className="my-page-subheading">保存データの保持</h3>
          <p className="my-page-text">
            {persistence === null ? '確認中…' : PERSISTENCE_LABELS[persistence]}
          </p>
          {persistence === 'not_persisted' && (
            <button
              type="button"
              className="ui-button"
              onClick={() => void requestPersistence()}
            >
              ブラウザに保持を依頼する
            </button>
          )}
        </div>

        <div className="my-page-block">
          <h3 className="my-page-subheading">削除したタスクの完全消去</h3>
          <p className="my-page-text">
            削除したタスクは、研究データを守るため90日間この端末に残り、その後自動で消去されます。今すぐ完全に消去することもできます（研究用データからも消えます）。
          </p>
          {confirmingPurge ? (
            <div
              className="my-page-confirm"
              role="group"
              aria-label="完全消去の確認"
            >
              <p className="my-page-confirm-text">
                削除したタスクを完全に消去しますか？ 元に戻せません。
              </p>
              <div className="ui-actions">
                <button
                  type="button"
                  className="ui-button my-page-danger-button"
                  onClick={() => void purgeDeleted()}
                >
                  消去する
                </button>
                <button
                  type="button"
                  className="ui-text-button"
                  onClick={() => setConfirmingPurge(false)}
                >
                  キャンセル
                </button>
              </div>
            </div>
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
          {purgeMessage && (
            <p className="ui-meta my-page-purge-message" aria-live="polite">
              {purgeMessage}
            </p>
          )}
        </div>
      </section>
    </main>
  )
}
