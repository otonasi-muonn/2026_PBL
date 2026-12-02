import { useRef, useState } from 'react'
import './TaskAddPage.css'

// この画面だけで使う仮のデータ（保存しない）
type DraftTask = {
  id: number
  parentId: number | null // null なら親タスク
  title: string
  deadline: string // 'YYYY-MM-DD'、'' は未設定
}

const DEMO_SUBTASKS = [
  { title: '取りかかる準備をする' },
  { title: '15分だけ進めてみる' },
  { title: '進んだところを確かめる' },
]

function formatDeadline(deadline: string) {
  const [year, month, day] = deadline.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  return `${month}/${day}(${'日月火水木金土'[date.getDay()]})`
}

export default function TaskAddPage() {
  const [tasks, setTasks] = useState<DraftTask[]>([])
  const [title, setTitle] = useState('')
  const [deadline, setDeadline] = useState('')
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editingTitle, setEditingTitle] = useState('')
  // ▼ で開いている親タスクの詳細（今日のタスクと同じ形）
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<number>>(new Set())
  // 締切の入力中は下書きとして保持し、確定したときだけ反映する
  const [deadlineDraft, setDeadlineDraft] = useState<{
    id: number
    value: string
  } | null>(null)
  // 詳細の中の「手動で追加」フォーム
  const [addingChildForId, setAddingChildForId] = useState<number | null>(null)
  const [newChildTitle, setNewChildTitle] = useState('')
  // 画面に表示しない連番なので、state ではなく ref で持つ
  const nextId = useRef(1)

  function toggleExpanded(id: number) {
    setExpandedIds((current) => {
      const next = new Set(current)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  function expand(id: number) {
    setExpandedIds((current) => new Set(current).add(id))
  }

  function addTask(withSplit: boolean) {
    const trimmedTitle = title.trim()
    if (!trimmedTitle) return

    const parent: DraftTask = {
      id: nextId.current++,
      parentId: null,
      title: trimmedTitle,
      deadline,
    }
    const children: DraftTask[] = withSplit
      ? DEMO_SUBTASKS.map((task) => ({
          ...task,
          id: nextId.current++,
          parentId: parent.id,
          deadline,
        }))
      : []

    setTasks((current) => [...current, parent, ...children])
    if (withSplit) expand(parent.id)
    setTitle('')
    setDeadline('')
  }

  // 登録済みの親タスクを、あとから AI分割（デモ）する
  function splitTask(parent: DraftTask) {
    const children: DraftTask[] = DEMO_SUBTASKS.map((task) => ({
      ...task,
      id: nextId.current++,
      parentId: parent.id,
      deadline: parent.deadline,
    }))

    setTasks((current) => [...current, ...children])
    expand(parent.id)
  }

  function cancelEdit() {
    setEditingId(null)
    setEditingTitle('')
  }

  function saveEdit() {
    const trimmedTitle = editingTitle.trim()
    if (!trimmedTitle) return

    setTasks((current) =>
      current.map((task) =>
        task.id === editingId ? { ...task, title: trimmedTitle } : task,
      ),
    )
    cancelEdit()
  }

  function deleteTask(id: number) {
    setTasks((current) =>
      current.filter((task) => task.id !== id && task.parentId !== id),
    )
    const editingTask = tasks.find((task) => task.id === editingId)
    if (editingId === id || editingTask?.parentId === id) cancelEdit()
    if (addingChildForId === id) {
      setAddingChildForId(null)
      setNewChildTitle('')
    }
  }

  // 締切は入力中は下書きのままにし、フォーカスが外れた時点で
  // 完全な日付（YYYY-MM-DD）の場合だけ親子まとめて反映する
  function commitDeadline(parent: DraftTask) {
    if (!deadlineDraft || deadlineDraft.id !== parent.id) return
    const value = deadlineDraft.value
    setDeadlineDraft(null)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value === parent.deadline) return
    setTasks((current) =>
      current.map((task) =>
        task.id === parent.id || task.parentId === parent.id
          ? { ...task, deadline: value }
          : task,
      ),
    )
  }

  function addChild(parent: DraftTask) {
    const trimmedTitle = newChildTitle.trim()
    if (!trimmedTitle) return

    const child: DraftTask = {
      id: nextId.current++,
      parentId: parent.id,
      title: trimmedTitle,
      deadline: parent.deadline,
    }
    setTasks((current) => [...current, child])
    setAddingChildForId(null)
    setNewChildTitle('')
  }

  function renderTask(task: DraftTask) {
    const isParent = task.parentId === null
    const isExpanded = isParent && expandedIds.has(task.id)
    return (
      <div
        className={
          isParent ? 'task-add-row task-add-row-parent' : 'task-add-row'
        }
      >
        {isParent && (
          <button
            type="button"
            className="task-add-toggle"
            aria-expanded={isExpanded}
            aria-label={`「${task.title}」の詳細を${isExpanded ? '閉じる' : '開く'}`}
            onClick={() => toggleExpanded(task.id)}
          >
            {isExpanded ? '▲' : '▼'}
          </button>
        )}
        {editingId === task.id ? (
          <form
            className="task-add-edit-form"
            onSubmit={(event) => {
              event.preventDefault()
              saveEdit()
            }}
          >
            <input
              className="ui-input task-add-edit-input"
              aria-label="タスク名を編集"
              value={editingTitle}
              onChange={(event) => setEditingTitle(event.target.value)}
              autoFocus
            />
            <div className="task-add-actions">
              <button
                type="submit"
                className="ui-button task-add-small-button"
                aria-label={`「${task.title}」の変更を決定`}
                disabled={!editingTitle.trim()}
              >
                決定
              </button>
              <button
                type="button"
                className="ui-button task-add-small-button"
                aria-label={`「${task.title}」の編集をキャンセル`}
                onClick={cancelEdit}
              >
                キャンセル
              </button>
            </div>
          </form>
        ) : (
          <span className="task-add-title">{task.title}</span>
        )}
        {task.deadline && (
          <span className="ui-pill">{formatDeadline(task.deadline)}</span>
        )}
        <div className="task-add-actions">
          {isParent && editingId !== task.id && (
            <button
              type="button"
              className="ui-button ui-button-strong task-add-small-button"
              aria-label={`「${task.title}」をAI分割`}
              onClick={() => splitTask(task)}
            >
              AI分割（デモ）
            </button>
          )}
          {editingId !== task.id && (
            <button
              type="button"
              className="ui-button task-add-small-button"
              aria-label={`「${task.title}」を編集`}
              onClick={() => {
                setEditingId(task.id)
                setEditingTitle(task.title)
              }}
            >
              編集
            </button>
          )}
          <button
            type="button"
            className="ui-button task-add-small-button"
            aria-label={`「${task.title}」を削除`}
            onClick={() => deleteTask(task.id)}
          >
            削除
          </button>
        </div>
      </div>
    )
  }

  function renderDetail(parent: DraftTask, children: DraftTask[]) {
    const isAddingChild = addingChildForId === parent.id
    return (
      <div className="task-add-detail">
        <>
          <span>締切:</span>
          <input
            type="date"
            className="ui-input task-add-meta-input"
            aria-label={`「${parent.title}」の締切`}
            value={
              deadlineDraft?.id === parent.id
                ? deadlineDraft.value
                : parent.deadline
            }
            onFocus={() =>
              setDeadlineDraft({ id: parent.id, value: parent.deadline })
            }
            onChange={(event) =>
              setDeadlineDraft({ id: parent.id, value: event.target.value })
            }
            onBlur={() => commitDeadline(parent)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                event.currentTarget.blur()
              }
            }}
          />
          <span>親タスク</span>
          {!isAddingChild && (
            <button
              type="button"
              className="ui-button task-add-small-button task-add-manual-add"
              onClick={() => {
                setAddingChildForId(parent.id)
                setNewChildTitle('')
              }}
            >
              手動で追加
            </button>
          )}
        </>
        {isAddingChild && (
          <form
            className="task-add-child-form"
            onSubmit={(event) => {
              event.preventDefault()
              addChild(parent)
            }}
          >
            <input
              className="ui-input task-add-child-input"
              aria-label="追加する小タスク"
              placeholder="小タスクを入力"
              value={newChildTitle}
              onChange={(event) => setNewChildTitle(event.target.value)}
              autoFocus
            />
            <button
              type="submit"
              className="ui-button ui-button-strong task-add-small-button"
              disabled={!newChildTitle.trim()}
            >
              追加
            </button>
            <button
              type="button"
              className="ui-button task-add-small-button"
              onClick={() => {
                setAddingChildForId(null)
                setNewChildTitle('')
              }}
            >
              キャンセル
            </button>
          </form>
        )}
        {children.length > 0 && (
          <ul className="task-add-subtasks" role="list">
            {children.map((child) => (
              <li key={child.id}>{renderTask(child)}</li>
            ))}
          </ul>
        )}
      </div>
    )
  }

  return (
    <main className="page task-add-page">
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          addTask(false)
        }}
      >
        <div className="task-add-header">
          <h1>タスク追加</h1>
          <div className="task-add-fields">
            <label className="task-add-field">
              <span className="task-add-field-label">締め切り</span>
              <input
                type="date"
                className="ui-input task-add-meta-input"
                value={deadline}
                onChange={(event) => setDeadline(event.target.value)}
              />
            </label>
          </div>
        </div>
        <p className="ui-note">
          モック画面です。追加したタスクはこの画面の中だけで表示され、保存はされません。今日・今週・カレンダーの画面にも反映されません。
        </p>
        <div className="task-add-row">
          <input
            className="ui-input task-add-entry-input"
            aria-label="タスク・目標"
            placeholder="タスク・目標を入力（例: 英語の小テストに備える）"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
          <button type="submit" className="ui-button" disabled={!title.trim()}>
            手動で追加
          </button>
          <button
            type="button"
            className="ui-button ui-button-strong"
            disabled={!title.trim()}
            onClick={() => addTask(true)}
          >
            AI分割（デモ）
          </button>
        </div>
        <p className="task-add-help">
          AI分割（デモ）は実際のAIには接続していません。入力内容にかかわらず、同じサンプルの小さなタスクを表示します。登録したタスクからも、あとから分割できます。
        </p>
      </form>
      <section aria-labelledby="task-add-list-heading">
        <h2 id="task-add-list-heading" className="task-add-section-title">
          登録したタスク
        </h2>
        {tasks.length === 0 ? (
          <p className="task-add-empty">
            まだタスクはありません。上の入力欄から追加できます。
          </p>
        ) : (
          <ul className="task-add-list" role="list">
            {tasks
              .filter((task) => task.parentId === null)
              .map((parent) => {
                const children = tasks.filter(
                  (task) => task.parentId === parent.id,
                )
                return (
                  <li
                    key={parent.id}
                    className="task-add-group task-add-parent-box"
                  >
                    {renderTask(parent)}
                    {expandedIds.has(parent.id) &&
                      renderDetail(parent, children)}
                  </li>
                )
              })}
          </ul>
        )}
      </section>
    </main>
  )
}
