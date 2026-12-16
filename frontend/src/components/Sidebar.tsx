import { useAppData } from '../hooks/useAppData'
import { resolveAvatarDisplay } from '../lib/userProfile'
import type { Page } from '../types'

type SidebarProps = {
  currentPage: Page
  onNavigate: (page: Page) => void
}

const MAIN_MENU_ITEMS: { page: Page; label: string }[] = [
  { page: 'add', label: 'タスク追加' },
  { page: 'today', label: '今日のタスク' },
  { page: 'week', label: '今週の予定' },
  { page: 'calendar', label: 'カレンダー' },
]

export default function Sidebar({ currentPage, onNavigate }: SidebarProps) {
  const { userProfile } = useAppData()
  const avatar = resolveAvatarDisplay(userProfile)
  const isMyPage = currentPage === 'me'
  return (
    <aside className="sidebar">
      <button
        type="button"
        className={isMyPage ? 'sidebar-profile active' : 'sidebar-profile'}
        aria-label="マイページへ"
        aria-current={isMyPage ? 'page' : undefined}
        onClick={() => onNavigate('me')}
      >
        <span className="sidebar-avatar" aria-hidden="true">
          {avatar.kind === 'image' ? (
            <img src={avatar.src} alt="" className="sidebar-avatar-img" />
          ) : (
            avatar.text
          )}
        </span>
        <span className="sidebar-username">{userProfile.name}</span>
      </button>

      <nav className="sidebar-nav" aria-label="メインメニュー">
        {MAIN_MENU_ITEMS.map((item) => {
          const isActive = currentPage === item.page
          return (
            <button
              key={item.page}
              type="button"
              className={isActive ? 'sidebar-button active' : 'sidebar-button'}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onNavigate(item.page)}
            >
              {item.label}
            </button>
          )
        })}
      </nav>

      <hr className="sidebar-divider" />

      <div className="sidebar-sub">
        <button
          type="button"
          className={isMyPage ? 'sidebar-button active' : 'sidebar-button'}
          aria-current={isMyPage ? 'page' : undefined}
          onClick={() => onNavigate('me')}
        >
          マイページ
        </button>
        <button
          type="button"
          className={
            currentPage === 'rses' ? 'sidebar-link active' : 'sidebar-link'
          }
          aria-current={currentPage === 'rses' ? 'page' : undefined}
          onClick={() => onNavigate('rses')}
        >
          アンケート（開発用）
        </button>
      </div>
    </aside>
  )
}
