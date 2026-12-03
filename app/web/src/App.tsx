import { type ActiveView, useStore } from './store'
import { PlacesRail } from './components/PlacesRail'
import { Sidebar } from './components/Sidebar'
import { ChatPage } from './components/ChatPage'
import { TeamMapPage } from './components/TeamMapPage'
import { WipPage } from './components/WipPage'
import { SettingsPage } from './components/SettingsPage'
import { FilesPage } from './components/FilesPage'
import { SkillsPage } from './components/SkillsPage'
import { AutomationsPage } from './components/AutomationsPage'
import { InboxPage } from './components/InboxPage'
import { CommandPalette } from './components/CommandPalette'

export function App() {
  const activeView = useStore(s => s.activeView)

  return (
    <div className="flex h-full overflow-hidden bg-[#0e0e11] text-[#e8e8f0]">
      <PlacesRail />
      {activeView === 'chat' && <Sidebar />}
      <div className="flex flex-1 flex-col overflow-hidden min-w-0">
        {activeView === 'chat'    && <ChatPage />}
        {activeView === 'map'     && <TeamMapPage />}
        {activeView === 'setting' && <SettingsPage />}
        {activeView === 'files'   && <FilesPage />}
        {activeView === 'idea'    && <SkillsPage />}
        {activeView === 'note'    && <AutomationsPage />}
        {activeView === 'search'  && <InboxPage />}
        {activeView !== 'chat' && activeView !== 'map' && activeView !== 'setting'
          && activeView !== 'files' && activeView !== 'idea' && activeView !== 'note'
          && activeView !== 'search' && <WipPage view={activeView} />}
      </div>
      <CommandPalette />
    </div>
  )
}
