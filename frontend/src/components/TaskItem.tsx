import type { Task } from '../types/task'

type TaskItemProps = {
  task: Task
  onToggle?: (id: string) => void
}

export default function TaskItem({ task, onToggle }: TaskItemProps) {
  const completed = task.completedAt !== null
  return (
    <div className={completed ? 'task-item completed' : 'task-item'}>
      <input
        type="checkbox"
        className="task-item-checkbox"
        checked={completed}
        disabled={!onToggle}
        onChange={() => onToggle?.(task.id)}
        aria-label={`「${task.title}」の完了状態を切り替える`}
      />
      <span
        className={completed ? 'task-item-title completed' : 'task-item-title'}
      >
        {task.title}
      </span>
      {task.deadlineDate !== null && (
        <span className="task-item-meta">締切: {task.deadlineDate}</span>
      )}
    </div>
  )
}
