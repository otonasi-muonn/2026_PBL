import type { CandidateDraft } from '../lib/splitCandidates'
import { areDraftsValid, newManualDraft } from '../lib/splitCandidates'
import {
  TASK_DESCRIPTION_MAX_LENGTH,
  TASK_TITLE_MAX_LENGTH,
} from '../lib/taskRepository'
import './SplitCandidateEditor.css'

type SplitCandidateEditorProps = {
  drafts: CandidateDraft[]
  /** AI 分割に失敗したときの説明。成功したときは null */
  failureMessage: string | null
  /** 保存中はボタンを押せないようにする */
  busy: boolean
  /** 候補が 0 件でも確定できるか（親タスクだけを登録する場合） */
  allowEmpty: boolean
  confirmLabel: string
  onChange: (drafts: CandidateDraft[]) => void
  onConfirm: () => void
  onCancel: () => void
}

/** AI 分割の候補を編集・削除・追加してから確定する部品（確定するまで保存しない） */
export default function SplitCandidateEditor({
  drafts,
  failureMessage,
  busy,
  allowEmpty,
  confirmLabel,
  onChange,
  onConfirm,
  onCancel,
}: SplitCandidateEditorProps) {
  const valid = areDraftsValid(drafts)
  const canConfirm = !busy && valid && (allowEmpty || drafts.length > 0)

  const updateDraft = (
    key: string,
    patch: Partial<Pick<CandidateDraft, 'title' | 'description'>>,
  ) => {
    onChange(
      drafts.map((draft) =>
        draft.key === key ? { ...draft, ...patch } : draft,
      ),
    )
  }

  return (
    <div className="split-editor" role="group" aria-label="AI分割の候補">
      <p
        className={
          failureMessage
            ? 'split-editor-message failed'
            : 'split-editor-message'
        }
        role={failureMessage ? 'alert' : undefined}
      >
        {failureMessage ??
          'AIの分割案です。名前や手順メモの調整・追加・削除をしてから確定できます。'}
      </p>

      {drafts.length > 0 && (
        <ol className="split-editor-list">
          {drafts.map((draft, index) => (
            <li key={draft.key} className="split-editor-item">
              <div className="split-editor-row">
                <input
                  className="ui-input split-editor-input"
                  value={draft.title}
                  maxLength={TASK_TITLE_MAX_LENGTH}
                  placeholder="小タスクを入力"
                  aria-label={`小タスク${index + 1}の名前`}
                  onChange={(event) =>
                    updateDraft(draft.key, { title: event.target.value })
                  }
                />
                <button
                  type="button"
                  className="ui-button split-editor-small"
                  aria-label={`小タスク${index + 1}を候補から外す`}
                  disabled={busy}
                  onClick={() =>
                    onChange(drafts.filter((item) => item.key !== draft.key))
                  }
                >
                  削除
                </button>
              </div>
              <textarea
                className="ui-input split-editor-description-input"
                rows={2}
                value={draft.description}
                maxLength={TASK_DESCRIPTION_MAX_LENGTH}
                placeholder="手順やメモ（任意）"
                aria-label={`小タスク${index + 1}の詳細説明`}
                onChange={(event) =>
                  updateDraft(draft.key, { description: event.target.value })
                }
              />
            </li>
          ))}
        </ol>
      )}

      {!valid && (
        <p className="split-editor-message failed">
          名前が空の小タスクがあります。名前を入力するか、削除してください。
        </p>
      )}

      <div className="split-editor-actions">
        <button
          type="button"
          className="ui-button split-editor-small"
          disabled={busy}
          onClick={() => onChange([...drafts, newManualDraft()])}
        >
          ＋ 小タスクを追加
        </button>
        <span className="split-editor-spacer" />
        <button
          type="button"
          className="ui-button ui-button-strong"
          disabled={!canConfirm}
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
        <button
          type="button"
          className="ui-button"
          disabled={busy}
          onClick={onCancel}
        >
          キャンセル
        </button>
      </div>
    </div>
  )
}
