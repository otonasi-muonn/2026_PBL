import { useRef, useState } from 'react'
import { requestRsesScore } from '../lib/api'
import { createId } from '../lib/id'
import { getOrCreateParticipantId } from '../lib/participant'
import { rsesFailureMessage } from '../lib/rses'
import { markRsesAnswered } from '../lib/rsesAnswered'
import type { Page } from '../types'
import type {
  RsesAnswerValue,
  RsesScoreResultData,
} from '../types/questionnaire'

import './RsesFormPage.css'

const QUESTIONS = [
  '私は、自分自身にだいたい満足している。',
  '時々、自分はまったくダメだと思うことがある。',
  '私にはけっこう長所があると感じている。',
  '私は、他の大半の人と同じくらいに物事がこなせる。',
  '私には誇れるものが大してないと感じる。',
  '時々、自分は役に立たないと強く感じることがある。',
  '自分は少なくとも他の人と同じくらい価値のある人間だと感じている。',
  '自分のことをもう少し尊敬できたらいいと思う。',
  'よく、私は落ちこぼれだと思ってしまう。',
  '私は、自分のことを前向きに考えている。',
]

const ANSWER_OPTIONS: { value: RsesAnswerValue; label: string }[] = [
  { value: 'strongly_disagree', label: '強くそう思わない' },
  { value: 'disagree', label: 'そう思わない' },
  { value: 'agree', label: 'そう思う' },
  { value: 'strongly_agree', label: '強くそう思う' },
]

type RsesFormPageProps = {
  /**
   * 初回利用時（タスクも予定も無いとき）の必須回答かどうか。
   * true のときはスキップできず、回答が終わるまで他の画面へ進めない。
   */
  required?: boolean
  onNavigate?: (page: Page) => void
}

export default function RsesFormPage({
  required: requiredProp = false,
  onNavigate,
}: RsesFormPageProps) {
  // 回答が終わると回答済みが記録されて required が false に変わるため、
  // 画面を開いた時点の必須かどうかを保持し、完了画面まで表示をそろえる
  const [required] = useState(requiredProp)
  // 設問番号（1〜10）をキーにして、API 仕様の英語の回答値を保持する
  const [answers, setAnswers] = useState<Record<number, RsesAnswerValue>>({})
  // 画面の状態（submitting を加えることで通信中のボタン連打を防ぐ）
  const [status, setStatus] = useState<
    'answering' | 'submitting' | 'completed' | 'skipped'
  >('answering')
  // 採点 API から返ってきた結果（未採点・失敗時は null）
  const [scoreResult, setScoreResult] = useState<RsesScoreResultData | null>(
    null,
  )
  // 採点 API の呼び出しに失敗したときに画面へ出すメッセージ
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  // 1回の回答を表すIDと回答日時。失敗して再送するときは同じものを使い回し、
  // 回答を変更したとき・最初からやり直すときに作り直す（重複保存の防止）
  const pendingSubmission = useRef<{
    responseId: string
    answeredAt: string
  } | null>(null)

  const answeredCount = Object.keys(answers).length
  const isAllAnswered = answeredCount === QUESTIONS.length
  const isSubmitting = status === 'submitting'

  // 「回答を完了する」を押したときに採点 API を呼び出す
  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!isAllAnswered || isSubmitting) return // 応答がすべて揃っていない、または通信中なら何もしない

    setStatus('submitting') // 画面状態を「採点中」にする
    setErrorMessage(null)

    // 画面の { 1: 'agree', ... } を、API 仕様どおりの設問 1〜10 順の配列へ変換する
    const orderedAnswers = Array.from(
      { length: QUESTIONS.length },
      (_, index) => answers[index + 1],
    )

    // 参加者IDが取れないときは送信せず、エラーを表示して回答中に戻す
    let participantId: string
    try {
      participantId = await getOrCreateParticipantId()
    } catch {
      setErrorMessage(
        '回答を送信できませんでした。時間をおいて、もう一度「回答を完了する」を押してください。',
      )
      setStatus('answering')
      return
    }

    if (!pendingSubmission.current) {
      pendingSubmission.current = {
        responseId: createId(),
        answeredAt: new Date().toISOString(),
      }
    }

    // バックエンドの採点APIを呼ぶ（失敗時は例外ではなく `ok: false` と理由が返る）
    const result = await requestRsesScore({
      answers: orderedAnswers,
      responseId: pendingSubmission.current.responseId,
      participantId,
      answeredAt: pendingSubmission.current.answeredAt,
      utcOffsetMinutes: -new Date().getTimezoneOffset(),
      appMode: import.meta.env.PROD ? 'production' : 'development',
    })

    if (result.ok) {
      // 初回利用時の案内を止めるため、回答済みであることを端末に記録する
      try {
        await markRsesAnswered()
      } catch (error) {
        console.error('アンケート回答済みの記録に失敗しました', error)
      }
      setScoreResult(result.score)
      setStatus('completed')
    } else {
      setErrorMessage(rsesFailureMessage(result.reason))
      setStatus('answering')
    }
  }

  return (
    <main className="page rses-page">
      <h1>{required ? 'アンケート' : 'アンケート（任意）'}</h1>
      <p>
        {required
          ? 'はじめにアンケートへの回答をお願いします。回答が終わるまで他の操作はできません。'
          : '初回と約4週間後の2回、任意で回答できます。回答しなくてもアプリは使えます。'}
      </p>
      {status === 'answering' || status === 'submitting' ? ( // 回答中または採点中のときはフォームを表示する
        <form onSubmit={handleSubmit}>
          {QUESTIONS.map((question, index) => {
            const questionNumber = index + 1

            return (
              <fieldset
                key={questionNumber}
                className="ui-box rses-question" // 画面状態が「採点中」のときは選択肢を無効化する
                disabled={isSubmitting}
              >
                <legend className="rses-legend">
                  設問{questionNumber}. {question}
                </legend>
                <div className="rses-options">
                  {ANSWER_OPTIONS.map((option) => (
                    <label key={option.value} className="ui-pill rses-option">
                      <input
                        type="radio"
                        className="rses-radio"
                        name={`rses-question-${questionNumber}`}
                        value={option.value}
                        checked={answers[questionNumber] === option.value}
                        onChange={() => {
                          // 回答を変えたら別の回答として送るため、IDを作り直す
                          pendingSubmission.current = null
                          setAnswers((current) => ({
                            ...current,
                            [questionNumber]: option.value,
                          }))
                        }}
                      />
                      {option.label}
                    </label>
                  ))}
                </div>
              </fieldset>
            )
          })}
          <p className="rses-progress" aria-live="polite">
            回答済み {answeredCount} / {QUESTIONS.length}
          </p>
          {errorMessage && (
            <p className="rses-error" role="alert">
              {errorMessage}
            </p>
          )}
          <div className="rses-actions">
            <button
              type="submit"
              className="ui-button ui-button-strong"
              disabled={!isAllAnswered || isSubmitting}
            >
              {isSubmitting ? '採点中...' : '回答を完了する'}
            </button>
            {!required && (
              <button
                type="button"
                className="ui-button"
                disabled={isSubmitting}
                onClick={() => {
                  setErrorMessage(null)
                  setStatus('skipped')
                }}
              >
                スキップする
              </button>
            )}
          </div>
          <p className="rses-help">
            すべての設問を選ぶと「回答を完了する」を押せます。
          </p>
        </form>
      ) : (
        <section
          className="ui-box rses-result"
          aria-labelledby="rses-result-heading"
        >
          <h2 id="rses-result-heading" className="rses-result-heading">
            {status === 'completed'
              ? '回答ありがとうございました'
              : 'アンケートをスキップしました'}
          </h2>
          {status === 'completed' && scoreResult ? (
            <div>
              <p>
                <strong>合計得点: {scoreResult.totalScore} 点</strong>
                （10〜40点/高いほど自尊感情が高い傾向を示します）
              </p>
              <p className="ui-note">
                ※回答と採点結果は、研究用のスプレッドシートに保存されます。（文言はチーム確認中）
              </p>
            </div>
          ) : (
            <p>回答しなくてもアプリは利用できます。</p>
          )}
          <div className="rses-actions">
            {required && status === 'completed' && onNavigate && (
              <button
                type="button"
                className="ui-button ui-button-strong"
                onClick={() => onNavigate('today')}
              >
                今日のタスクへ
              </button>
            )}
            <button
              type="button"
              className="ui-button"
              onClick={() => {
                if (status === 'completed') {
                  setAnswers({})
                  setScoreResult(null)
                }
                pendingSubmission.current = null
                setErrorMessage(null)
                setStatus('answering')
              }}
            >
              {status === 'completed' ? '最初からやり直す' : 'アンケートに戻る'}
            </button>
          </div>
        </section>
      )}
    </main>
  )
}
