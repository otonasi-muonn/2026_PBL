import './FirstSurveyModal.css'

type FirstSurveyModalProps = {
  /** 「回答する」を押したとき（アンケート画面へ移動する） */
  onAnswer: () => void
  /**
   * 「すでに回答済みの方はこちら」を押したとき。
   * この案内が付く前に回答した人は回答済みの記録が無いため、
   * 本人の申告で回答済みとして記録し、案内を閉じる。
   */
  onAlreadyAnswered: () => void
}

/**
 * 初回利用時（タスクも予定も無く、アンケート未回答のとき）に画面いっぱいに出す案内。
 * 回答が終わるまで他の操作ができないよう、閉じるボタンは付けない。
 * 今日のタスク進捗100%で右下に出る小さなポップ（TodayPage）とは別のもの。
 */
export default function FirstSurveyModal({
  onAnswer,
  onAlreadyAnswered,
}: FirstSurveyModalProps) {
  return (
    <div className="first-survey-overlay">
      <div
        className="first-survey-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="first-survey-title"
      >
        <svg
          className="first-survey-cloud"
          viewBox="-8 -6 811 595"
          aria-hidden="true"
        >
          <path
            className="first-survey-cloud-shape"
            d="M 94 189 A 108 108 0 0 1 277 80 A 136 136 0 0 1 520 80 A 120 120 0 0 1 722 189 A 119 119 0 0 1 704 413 A 126 126 0 0 1 522 538 A 185 185 0 0 1 282 536 A 126 126 0 0 1 99 413 A 114 114 0 0 1 94 189 Z"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="first-survey-content">
          <p className="first-survey-title" id="first-survey-title">
            アンケート回答を
            <br />
            お願いします
          </p>
          <p className="first-survey-sub">
            はじめに、1分で終わる簡単な質問への
            <br />
            回答をお願いします。
            <br />
            回答が終わるまで操作できません。
          </p>
          <button
            type="button"
            className="first-survey-answer"
            onClick={onAnswer}
            autoFocus
          >
            回答する
          </button>
          <button
            type="button"
            className="first-survey-already"
            onClick={onAlreadyAnswered}
          >
            すでに回答済みの方はこちら
          </button>
        </div>
      </div>
    </div>
  )
}
