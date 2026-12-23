import { initializeApp } from 'firebase/app'
import { ReCaptchaEnterpriseProvider, initializeAppCheck } from 'firebase/app-check'
import { delMany, keys } from 'idb-keyval'
import { GoogleAuthProvider, getAuth, getRedirectResult, signInWithPopup, signInWithRedirect, signOut as fbSignOut } from 'firebase/auth'

const env = import.meta.env
const config = {
  apiKey: env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
  projectId: env.VITE_FIREBASE_PROJECT_ID as string | undefined,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined,
  appId: env.VITE_FIREBASE_APP_ID as string | undefined,
}

/** Without Firebase settings the app runs in local mode (data stays in this browser). */
export const cloudEnabled = Boolean(config.apiKey && config.projectId && config.appId)

export const app = cloudEnabled ? initializeApp(config) : null

// App Check: Firebase answers only this app (verified by reCAPTCHA in the background), not scripts
// using the API key. On when VITE_RECAPTCHA_ENTERPRISE_KEY is set (a reCAPTCHA key in this Google
// Cloud project). On localhost it uses a debug token registered in Firebase → App Check.
const siteKey = env.VITE_RECAPTCHA_ENTERPRISE_KEY as string | undefined
if (app && siteKey) {
  if (location.hostname === 'localhost') {
    ;(self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN: string | boolean }).FIREBASE_APPCHECK_DEBUG_TOKEN =
      (env.VITE_APPCHECK_DEBUG_TOKEN as string | undefined) || true
  }
  initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(siteKey), isTokenAutoRefreshEnabled: true })
}
export const auth = app ? getAuth(app) : null

/** Firestore and the cloud store, loaded when first needed. Only with cloudEnabled. */
export const cloud = () => import('./firestore')

// Whether someone was signed in here last time: Firebase takes a moment to tell, and Firestore is
// needed right after, so its code starts loading meanwhile.
const SIGNED_IN = 'car-records:signed-in'
export function rememberSignedIn(on: boolean) {
  try {
    if (on) localStorage.setItem(SIGNED_IN, '1')
    else localStorage.removeItem(SIGNED_IN)
  } catch {
    // storage blocked: it loads a moment later
  }
}
try {
  if (cloudEnabled && localStorage.getItem(SIGNED_IN) === '1') cloud().catch(() => {})
} catch {
  // storage blocked
}

const REDIRECTING = 'car-records:signing-in'

/** Signs in with Google. True once signed in (by popup); false when cancelled, or when it went by redirect. */
export async function signInWithGoogle(): Promise<boolean> {
  if (!auth) return false
  const provider = new GoogleAuthProvider()
  provider.setCustomParameters({ prompt: 'select_account' })
  try {
    await signInWithPopup(auth, provider)
    return true
  } catch (e) {
    // installed apps and some phones block popups: go by redirect instead
    const code = (e as { code?: string }).code
    if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
      // back from Google, the app shows the loading screen (not the sign-in) until it knows the result
      try {
        sessionStorage.setItem(REDIRECTING, '1')
      } catch {
        // storage blocked: the sign-in shows for a moment, nothing worse
      }
      await signInWithRedirect(auth, provider)
    } else if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') throw e
    return false
  }
}

/** Back from a redirect sign-in: true until Firebase has read its result (see finishRedirect). */
export function returningFromRedirect() {
  try {
    return sessionStorage.getItem(REDIRECTING) === '1'
  } catch {
    return false
  }
}
export async function finishRedirect() {
  try {
    if (auth) await getRedirectResult(auth)
  } finally {
    try {
      sessionStorage.removeItem(REDIRECTING)
    } catch {
      // storage blocked
    }
  }
}

/** Sign out, and clear this account's files cached on the device. */
export async function signOut() {
  const stale = (await keys().catch(() => [])).filter(k => String(k).startsWith('file-cache:'))
  await delMany(stale).catch(() => {})
  if (auth) await fbSignOut(auth)
}
