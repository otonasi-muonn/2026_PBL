import type { CandidateDraft } from '../lib/splitCandidates'
import { areDraftsValid, newManualDraft } from '../lib/splitCandidates'
import {
  TASK_DESCRIPTION_MAX_LENGTH,
  TASK_TITLE_MAX_LENGTH,
} from '../lib/taskRepository'
import Icon from './Icon'
import './SplitCandidateEditor.css'

type SplitCandidateEditorProps = {
  drafts: CandidateDraft[]
  /** 分割に失敗したときの説明。成功したときは null */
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

/** 小さく分けた候補を編集・削除・追加してから確定する部品（確定するまで保存しない） */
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
    <div className="split-editor" role="group" aria-label="小タスクの候補">
      <p
        className="split-editor-message"
        role={failureMessage ? 'alert' : undefined}
      >
        {failureMessage ?? (
          <>
            <Icon name="sparkle" className="split-editor-sparkle" />
            こう分けてみました。自由に直してから追加できます。
          </>
        )}
      </p>

      {drafts.length > 0 && (
        <ol className="split-editor-list">
          {drafts.map((draft, index) => (
            <li key={draft.key} className="split-editor-item">
              <span className="split-editor-number" aria-hidden="true">
                {index + 1}
              </span>
              <div className="split-editor-fields">
                <input
                  className="ui-input"
                  value={draft.title}
                  maxLength={TASK_TITLE_MAX_LENGTH}
                  placeholder="小タスクを入力"
                  aria-label={`小タスク${index + 1}の名前`}
                  onChange={(event) =>
                    updateDraft(draft.key, { title: event.target.value })
                  }
                />
                <textarea
                  className="ui-input split-editor-description"
                  rows={draft.description ? 2 : 1}
                  value={draft.description}
                  maxLength={TASK_DESCRIPTION_MAX_LENGTH}
                  placeholder="手順やメモ（任意）"
                  aria-label={`小タスク${index + 1}のメモ`}
                  onChange={(event) =>
                    updateDraft(draft.key, { description: event.target.value })
                  }
                />
              </div>
              <button
                type="button"
                className="ui-icon-button"
                aria-label={`小タスク${index + 1}を候補から外す`}
                title="候補から外す"
                disabled={busy}
                onClick={() =>
                  onChange(drafts.filter((item) => item.key !== draft.key))
                }
              >
                <Icon name="close" />
              </button>
            </li>
          ))}
        </ol>
      )}

      {!valid && (
        <p className="split-editor-message is-invalid">
          名前が空の小タスクがあります。名前を入力するか、候補から外してください。
        </p>
      )}

      <div className="split-editor-actions">
        <button
          type="button"
          className="ui-text-button"
          disabled={busy}
          onClick={() => onChange([...drafts, newManualDraft()])}
        >
          <Icon name="plus" />
          小タスクを追加
        </button>
        <span className="split-editor-spacer" />
        <button
          type="button"
          className="ui-text-button"
          disabled={busy}
          onClick={onCancel}
        >
          キャンセル
        </button>
        <button
          type="button"
          className="ui-button ui-button-strong"
          disabled={!canConfirm}
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  )
}
