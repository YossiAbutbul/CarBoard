import { lazy, useState, type ComponentType } from 'react'

/**
 * A screen whose code loads apart from the app's start. Once loaded it is shown at once, in the same
 * tap: React's own lazy() always waits a moment, and an iPhone opens the keyboard for a field that
 * focuses itself only during the tap. Needs a <Suspense> around it for when it is not here yet.
 */
export function later<P extends object>(load: () => Promise<ComponentType<P>>) {
  let ready: ComponentType<P> | null = null
  const get = () => load().then(c => (ready = c))
  const Wait = lazy(() => get().then(c => ({ default: c }))) as unknown as ComponentType<P>
  function Later(props: P) {
    const [View] = useState<ComponentType<P>>(() => ready ?? Wait) // stays the same while it is open
    return <View {...props} />
  }
  Later.preload = get
  return Later
}

/** A file of an older version is gone after a release (only before the app is kept on the device): load the new one. */
export function reloadOnMissingFile() {
  const KEY = 'car-records:reloaded'
  window.addEventListener('vite:preloadError', () => {
    try {
      if (!navigator.onLine || Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) < 60_000) return // once: then the error page
      sessionStorage.setItem(KEY, String(Date.now()))
      location.reload()
    } catch {
      // storage blocked: the error page has a reload button
    }
  })
}
