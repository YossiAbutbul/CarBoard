import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from 'firebase/firestore'
import { app } from './firebase'

/*
 * Firestore is about half of the app's code, so it is never imported directly: only through cloud()
 * in ./firebase, once someone is signed in. The sign-in screen and guests do not wait for it.
 */

// Offline cache: the app opens and works without a connection, and syncs when it is back.
export const db = initializeFirestore(app!, { ignoreUndefinedProperties: true, localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) })
export { deleteDoc, doc, getDoc, setDoc } from 'firebase/firestore'
export { firebaseStore } from './firebaseStore'
