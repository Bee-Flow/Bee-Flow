import React from 'react'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { TranslationProvider } from './hooks/useTranslation'
import { ThemeProvider } from './components/appearance/ThemeContext'
import AppEditorShell from './components/admin/Studio/AppStudio/editor/AppEditorShell'
import BuilderChatPane from './components/admin/Studio/AppStudio/chat/BuilderChatPane'
import './index.css'
await Promise.all([import('./tailwind-utilities.css'), import('./themes.css'), import('./app.css')])
const params = new URLSearchParams(location.search)
const tpl = params.get('tpl') || 'app-team-hub'
const app = await fetch(`/__h_${tpl}.json`).then(r => r.json())
const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <QueryClientProvider client={qc}>
    <ThemeProvider initialOverride={{ preset: params.get('theme') === 'dark' ? 'dark' : 'light', allowUserOverride: false } as never}>
      <TranslationProvider>
        <div style={{ height: '100vh' }}>
          <AppEditorShell app={app} onClose={() => {}} onAppUpdated={() => {}} chatSlot={<BuilderChatPane appId={app.id} />} />
        </div>
      </TranslationProvider>
    </ThemeProvider>
  </QueryClientProvider>,
)
