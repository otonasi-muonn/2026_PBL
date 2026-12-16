import { useAppData } from '../hooks/useAppData'
import type { Page } from '../types'
import Avatar from './Avatar'
import type { IconName } from './Icon'
import Icon from './Icon'

// アプリ全体のナビゲーション。広い画面では左のサイドバー、狭い画面では下部のタブバーになる
// （同じ要素を CSS で並べ替える）。アンケートはマイページから開くため、ここには置かない。

type AppNavProps = {
  currentPage: Page
  onNavigate: (page: Page) => void
}

const MAIN_ITEMS: { page: Page; label: string; icon: IconName }[] = [
  { page: 'today', label: '今日', icon: 'today' },
  { page: 'week', label: '予定', icon: 'schedule' },
  { page: 'add', label: 'タスク', icon: 'tasks' },
  { page: 'calendar', label: 'カレンダー', icon: 'calendar' },
]

/** マイページから開く画面（ナビではマイページを現在地として示す） */
const MY_PAGE_CHILDREN: Page[] = ['rses']

export default function AppNav({ currentPage, onNavigate }: AppNavProps) {
  const { userProfile } = useAppData()
  const isMyPage =
    currentPage === 'me' || MY_PAGE_CHILDREN.includes(currentPage)

  return (
    <nav className="app-nav" aria-label="メインメニュー">
      <ul className="app-nav-list">
        {MAIN_ITEMS.map((item) => {
          const active = currentPage === item.page
          return (
            <li key={item.page}>
              <button
                type="button"
                className="app-nav-link"
                aria-current={active ? 'page' : undefined}
                onClick={() => onNavigate(item.page)}
              >
                <Icon name={item.icon} className="app-nav-icon" />
                <span className="app-nav-label">{item.label}</span>
              </button>
            </li>
          )
        })}
        <li className="app-nav-item-me">
          <button
            type="button"
            className="app-nav-link app-nav-me"
            aria-current={isMyPage ? 'page' : undefined}
            onClick={() => onNavigate('me')}
          >
            <Avatar profile={userProfile} className="app-nav-avatar" />
            <span className="app-nav-me-text">
              <span className="app-nav-me-name">{userProfile.name}</span>
              <span className="app-nav-label">マイページ</span>
            </span>
          </button>
        </li>
      </ul>
    </nav>
  )
}
