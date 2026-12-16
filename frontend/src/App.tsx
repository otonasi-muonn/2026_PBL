import { useState } from 'react'
import './App.css'
import type { Page } from './types'
import AppNav from './components/AppNav'
import Icon from './components/Icon'
import TaskAddPage from './pages/TaskAddPage'
import TodayPage from './pages/TodayPage'
import WeekPage from './pages/WeekPage'
import CalendarPage from './pages/CalendarPage'
import MyPage from './pages/MyPage'
import RsesFormPage from './pages/RsesFormPage'

export default function App() {
  const [currentPage, setCurrentPage] = useState<Page>('today')

  const navigate = (page: Page) => {
    setCurrentPage(page)
    // 前の画面のスクロール位置のまま開かないよう、先頭から表示する
    window.scrollTo(0, 0)
  }

  const renderPage = () => {
    switch (currentPage) {
      case 'add':
        return <TaskAddPage />
      case 'today':
        return <TodayPage onNavigate={navigate} />
      case 'week':
        return <WeekPage />
      case 'calendar':
        return <CalendarPage />
      case 'me':
        return <MyPage onNavigate={navigate} />
      case 'rses':
        return (
          <>
            <div className="page-back">
              <button
                type="button"
                className="ui-text-button"
                onClick={() => navigate('me')}
              >
                <Icon name="chevronLeft" />
                マイページ
              </button>
            </div>
            <RsesFormPage />
          </>
        )
    }
  }

  return (
    <div className="app">
      <AppNav currentPage={currentPage} onNavigate={navigate} />
      <div className="app-main">{renderPage()}</div>
    </div>
  )
}
