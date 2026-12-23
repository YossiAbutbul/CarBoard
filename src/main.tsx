import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import App from './App'
import { UpdateBanner } from './components/UpdateBanner'
import { DialogHost } from './components/Dialog'
import { InstallPrompt } from './components/InstallPrompt'
import { reloadOnMissingFile } from './lib/later'
import { watchKeyboard } from './lib/keyboard'
import { ErrorBoundary } from './components/ErrorBoundary'
import { NotFound } from './components/ErrorPage'
import './styles.css'
import './styles-pages.css'
import './styles-avatar.css'
import './styles-desk.css'

// When a new deploy is downloaded, the update banner asks before reloading; an open app checks hourly.
const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    // often found at startup, before the banner is on screen: keep it for the banner to pick up
    const apply = () => updateSW(true)
    ;(window as unknown as { __pendingUpdate?: () => void }).__pendingUpdate = apply
    window.dispatchEvent(new CustomEvent('app-update', { detail: apply }))
  },
  onRegisteredSW(_url, reg) {
    if (reg) setInterval(() => reg.update(), 60 * 60 * 1000)
  },
})

// A family invite link (?join=CODE): keep the code (through sign-in, if needed) and tidy the address.
const join = new URLSearchParams(location.search).get('join')
if (join) {
  try {
    localStorage.setItem('car-records:join', join)
  } catch {
    // storage blocked: the code can still be typed in settings
  }
  history.replaceState(null, '', location.pathname)
}

// A shared car (?price=PLATE): open it in מחירון, and tidy the address.
const sharedPlate = new URLSearchParams(location.search).get('price')
if (sharedPlate) {
  try {
    sessionStorage.setItem('car-records:price', sharedPlate.replace(/\D/g, ''))
  } catch {
    // storage blocked: the app opens as usual
  }
  history.replaceState(null, '', location.pathname)
}

// The app lives at one address; every other one (Vercel sends them all here) is a 404 page.
const knownPath = ['/', '/index.html'].includes(location.pathname)

watchKeyboard()
reloadOnMissingFile()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>{knownPath ? <App /> : <NotFound />}</ErrorBoundary>
    <UpdateBanner />
    <DialogHost />
    <InstallPrompt />
  </StrictMode>,
)
