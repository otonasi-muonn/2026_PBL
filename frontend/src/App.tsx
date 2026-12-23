import { useState } from 'react'
import './App.css'
import type { Page } from './types'
import AppNav from './components/AppNav'
import FirstSurveyModal from './components/FirstSurveyModal'
import Icon from './components/Icon'
import { useAppData } from './hooks/useAppData'
import { markRsesAnswered } from './lib/rsesAnswered'
import TaskAddPage from './pages/TaskAddPage'
import TodayPage from './pages/TodayPage'
import WeekPage from './pages/WeekPage'
import CalendarPage from './pages/CalendarPage'
import MyPage from './pages/MyPage'
import RsesFormPage from './pages/RsesFormPage'

export default function App() {
  const [currentPage, setCurrentPage] = useState<Page>('today')
  const { status, tasks, calendarEvents, rsesAnsweredAt } = useAppData()

  // 初回利用時（タスクも予定も無く、アンケート未回答）は、回答が終わるまで
  // 他の操作ができないよう大きな案内を出す。参加者IDなどは起動時に作られるため、
  // 「DBに何も入っていない」はタスク・予定が0件で未回答、とみなす。
  const needsFirstSurvey =
    status === 'ready' &&
    tasks.length === 0 &&
    calendarEvents.length === 0 &&
    rsesAnsweredAt === null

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
            {!needsFirstSurvey && (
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
            )}
            <RsesFormPage required={needsFirstSurvey} onNavigate={navigate} />
          </>
        )
    }
  }

  return (
    <div className="app">
      <AppNav currentPage={currentPage} onNavigate={navigate} />
      <div className="app-main">{renderPage()}</div>
      {needsFirstSurvey && currentPage !== 'rses' && (
        <FirstSurveyModal
          onAnswer={() => navigate('rses')}
          onAlreadyAnswered={() => {
            // この案内が付く前に回答した人は記録が無いため、申告で回答済みにする
            void markRsesAnswered().catch((error: unknown) => {
              console.error('アンケート回答済みの記録に失敗しました', error)
            })
          }}
        />
      )}
    </div>
  )
}
