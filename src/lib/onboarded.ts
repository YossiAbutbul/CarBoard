const KEY = 'car-records:onboarded'

export function isOnboarded() {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}
/** Signing out: whoever uses the app next on this device (a guest, another account) gets the first run. */
export function resetOnboarded() {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // storage blocked
  }
}
export function markOnboarded() {
  try {
    localStorage.setItem(KEY, '1')
  } catch {
    // storage blocked: the guide shows again next visit
  }
}
