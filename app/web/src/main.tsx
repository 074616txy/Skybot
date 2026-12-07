import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import { App } from './App'
import { USE_MOCK } from './api/skybotApi'
import { migrateLegacyChatRoute } from './store'

try {
  if (!USE_MOCK) migrateLegacyChatRoute()
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
} catch (e) {
  const div = document.createElement('div')
  div.style.cssText = 'color:red;padding:20px;font-family:monospace;white-space:pre-wrap'
  div.textContent = String(e) + '\n\n' + (e instanceof Error ? e.stack ?? '' : '')
  document.getElementById('root')!.appendChild(div)
  console.error('ROOT CRASH:', e)
}
