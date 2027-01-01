import '@fontsource-variable/manrope'
import '@fontsource-variable/jetbrains-mono'
import '@xterm/xterm/css/xterm.css'
import './styles.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { DetachedSession } from './DetachedSession'
import { EditorWindow } from './EditorWindow'

const query = new URLSearchParams(window.location.search)
const detachedSession = query.get('detached')
const detachedProfile = query.get('profile')
const editorMode = query.get('editor') === '1'

// Apply the stored interface theme before React paints so there is no flash.
try {
  const raw = window.localStorage.getItem('bwssh-preferences')
  const stored = raw ? JSON.parse(raw) : null
  const preference = stored?.state?.uiTheme ?? 'light'
  const resolved =
    preference === 'system'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : preference
  document.documentElement.dataset.theme = resolved
  document.documentElement.style.colorScheme = resolved
  const fontScale = stored?.state?.uiFontScale
  document.documentElement.style.setProperty(
    '--ui-font-scale',
    String(
      typeof fontScale === 'number' && Number.isFinite(fontScale)
        ? Math.min(1.4, Math.max(0.9, fontScale))
        : 1.15,
    ),
  )
} catch {
  document.documentElement.dataset.theme = 'light'
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {editorMode ? (
      <EditorWindow />
    ) : detachedSession && detachedProfile ? (
      <DetachedSession sessionId={detachedSession} profileId={detachedProfile} />
    ) : (
      <App />
    )}
  </StrictMode>,
)
