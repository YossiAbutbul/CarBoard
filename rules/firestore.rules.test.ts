import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest'
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing'
import { arrayRemove, arrayUnion, collection, deleteDoc, deleteField, doc, getDoc, getDocs, increment, setDoc, setLogLevel, updateDoc, writeBatch, type Firestore } from 'firebase/firestore'

/*
 * Who may read and write what (firestore.rules), against the Firestore emulator: npm run test:rules.
 * Ana and Ben are a family (Ana made it). Dan is signed in, and a stranger to them.
 */

let env: RulesTestEnvironment
const as = (uid: string) => env.authenticatedContext(uid).firestore() as unknown as Firestore
const nobody = () => env.unauthenticatedContext().firestore() as unknown as Firestore
/** Puts data in place without the rules. */
const seed = (f: (db: Firestore) => Promise<unknown>) => env.withSecurityRulesDisabled(async c => void (await f(c.firestore() as unknown as Firestore)))

const DAY = 24 * 60 * 60 * 1000
const CODE = 'ABCDEFGHJK'
const car = { id: 'car1', name: 'Kia', plate: '12-345-67' }
const vault = { v: 1, kid: 'k', salt: 's', pass: { iv: 'i', data: 'd', salt: 's', iters: 600000 }, bio: [], codes: { car1: { iv: 'i', data: 'd' } } }
const invite = (family: string, by: string, expires = Date.now() + 6 * DAY) => ({ family, by, name: 'Ana', expires })

beforeAll(async () => {
  setLogLevel('silent') // a refused write is what most tests here want, not news
  env = await initializeTestEnvironment({ projectId: 'demo-carboard', firestore: { rules: readFileSync('firestore.rules', 'utf8') } })
})
afterAll(() => env?.cleanup())
beforeEach(async () => {
  await env.clearFirestore()
  await seed(async db => {
    await setDoc(doc(db, 'families/ana'), { members: ['ana', 'ben'], names: { ana: 'Ana', ben: 'Ben' }, owner: 'ana', created: 1 })
    await setDoc(doc(db, 'users/ana/meta/family'), { fid: 'ana' })
    await setDoc(doc(db, 'users/ben/meta/family'), { fid: 'ana' })
    await setDoc(doc(db, 'users/ana/cars/car1'), car)
    await setDoc(doc(db, 'users/ana/services/s1'), { id: 's1', car_id: 'car1' })
    await setDoc(doc(db, 'users/ana/meta/vault'), vault)
  })
})

describe('cars and their records', () => {
  it('the owner reads, writes and deletes', async () => {
    const db = as('ana')
    await assertSucceeds(getDocs(collection(db, 'users/ana/cars')))
    await assertSucceeds(setDoc(doc(db, 'users/ana/cars/car2'), { id: 'car2', name: 'Mazda' }))
    await assertSucceeds(deleteDoc(doc(db, 'users/ana/cars/car1')))
  })
  it('the family reads and updates, and deletes records but not the car', async () => {
    const db = as('ben')
    await assertSucceeds(getDocs(collection(db, 'users/ana/cars')))
    await assertSucceeds(updateDoc(doc(db, 'users/ana/cars/car1'), { name: 'Our Kia' }))
    await assertSucceeds(setDoc(doc(db, 'users/ana/fuel/f1'), { id: 'f1', car_id: 'car1' }))
    await assertSucceeds(deleteDoc(doc(db, 'users/ana/services/s1')))
    await assertFails(deleteDoc(doc(db, 'users/ana/cars/car1')))
  })
  it('strangers, and visitors who did not sign in, get nothing', async () => {
    for (const db of [as('dan'), nobody()]) {
      await assertFails(getDoc(doc(db, 'users/ana/cars/car1')))
      await assertFails(getDocs(collection(db, 'users/ana/services')))
      await assertFails(updateDoc(doc(db, 'users/ana/cars/car1'), { name: 'x' }))
      await assertFails(deleteDoc(doc(db, 'users/ana/services/s1')))
    }
  })
  it('pointing at a family is not enough: its own list decides', async () => {
    await seed(db => setDoc(doc(db, 'users/dan/meta/family'), { fid: 'ana' }))
    await assertFails(getDoc(doc(as('dan'), 'users/ana/cars/car1')))
  })
  it('refuses a wrong id, text that is too long, and unknown tables', async () => {
    const db = as('ana')
    await assertFails(setDoc(doc(db, 'users/ana/cars/car2'), { id: 'other', name: 'x' }))
    await assertFails(setDoc(doc(db, 'users/ana/services/s2'), { id: 's2', notes: 'x'.repeat(2001) }))
    await assertFails(setDoc(doc(db, 'users/ana/secrets/a'), { id: 'a' }))
  })
})

describe('car codes', () => {
  it('open to their owner', async () => {
    const at = doc(as('ana'), 'users/ana/meta/vault')
    await assertSucceeds(getDoc(at))
    await assertSucceeds(setDoc(at, { ...vault, codes: {} }))
    await assertSucceeds(deleteDoc(at))
  })
  it('closed to everyone else, the family too', async () => {
    for (const db of [as('ben'), as('dan'), nobody()]) {
      const at = doc(db, 'users/ana/meta/vault')
      await assertFails(getDoc(at))
      await assertFails(setDoc(at, vault))
      await assertFails(deleteDoc(at))
    }
  })
  it('hold only the sealed fields', async () => {
    await assertFails(setDoc(doc(as('ana'), 'users/ana/meta/vault'), { ...vault, code: '1234' }))
  })
})

describe('car codes sealed to a family member', () => {
  const sealed = { to: 'ben-key', from: 'f', src: 's', codes: { car1: { iv: 'i', data: 'd' } } }
  it('read by that member only, and by whoever sealed them', async () => {
    await assertSucceeds(setDoc(doc(as('ana'), 'users/ana/shared/ben'), sealed))
    await assertSucceeds(getDocs(collection(as('ana'), 'users/ana/shared')))
    await assertSucceeds(getDoc(doc(as('ben'), 'users/ana/shared/ben')))
    await seed(db => updateDoc(doc(db, 'families/ana'), { members: ['ana', 'ben', 'eli'] }))
    await seed(db => setDoc(doc(db, 'users/eli/meta/family'), { fid: 'ana' }))
    for (const db of [as('eli'), as('dan'), nobody()]) await assertFails(getDoc(doc(db, 'users/ana/shared/ben')))
    await assertFails(getDocs(collection(as('ben'), 'users/ana/shared')))
  })
  it('no longer read by a member who left', async () => {
    await seed(async db => {
      await setDoc(doc(db, 'users/ana/shared/ben'), sealed)
      await updateDoc(doc(db, 'families/ana'), { members: ['ana'] })
    })
    await assertFails(getDoc(doc(as('ben'), 'users/ana/shared/ben')))
  })
  it('written only by the owner of the codes', async () => {
    await assertFails(setDoc(doc(as('ben'), 'users/ana/shared/ben'), sealed))
    await assertFails(setDoc(doc(as('ana'), 'users/ana/shared/ben'), { ...sealed, code: '1234' }))
  })
  it('a public key is read by the family, and set only by its owner', async () => {
    await assertSucceeds(setDoc(doc(as('ben'), 'users/ben/meta/key'), { pub: 'k' }))
    await assertSucceeds(getDoc(doc(as('ana'), 'users/ben/meta/key')))
    await assertFails(getDoc(doc(as('dan'), 'users/ben/meta/key')))
    await assertFails(setDoc(doc(as('ana'), 'users/ben/meta/key'), { pub: 'x' }))
  })
})

describe('personal settings', () => {
  const good = {
    'meta/profile': { name: 'Ana' },
    'meta/order': { cars: ['car1'] },
    'meta/prefs': { days: [30, 7], late: true, family: false },
    'push/phone1': { endpoint: 'https://push.example/1', keys: { p256dh: 'p', auth: 'a' }, created: 1, ua: 'phone' },
  }
  it.each(Object.entries(good))('%s: only its owner', async (path, data) => {
    await assertSucceeds(setDoc(doc(as('ana'), `users/ana/${path}`), data))
    await assertSucceeds(getDoc(doc(as('ana'), `users/ana/${path}`)))
    for (const db of [as('ben'), as('dan')]) {
      await assertFails(getDoc(doc(db, `users/ana/${path}`)))
      await assertFails(setDoc(doc(db, `users/ana/${path}`), data))
    }
  })
  it('refuses values the app never writes', async () => {
    const db = as('ana')
    await assertFails(setDoc(doc(db, 'users/ana/meta/prefs'), { days: [3], late: true }))
    await assertFails(setDoc(doc(db, 'users/ana/meta/profile'), { name: 'x'.repeat(41) }))
    await assertFails(setDoc(doc(db, 'users/ana/push/p'), { ...good['push/phone1'], endpoint: 'http://push.example/1' }))
  })
})

describe('files and the storage count', () => {
  /** An upload as the app does it: the record and the count together. */
  const upload = (db: Firestore, root: string, id: string, size: number, count = size) => {
    const b = writeBatch(db)
    b.set(doc(db, `users/${root}/files/${id}`), { name: 'file', type: 'image/jpeg', size, parts: 1, created: 1, counted: true })
    b.set(doc(db, `users/${root}/meta/quota`), { bytes: increment(count), files: increment(1), lastFile: id }, { merge: true })
    return b.commit()
  }
  const remove = (db: Firestore, root: string, id: string, size: number) => {
    const b = writeBatch(db)
    b.delete(doc(db, `users/${root}/files/${id}`))
    b.set(doc(db, `users/${root}/meta/quota`), { bytes: increment(-size), files: increment(-1), lastFile: id }, { merge: true })
    return b.commit()
  }
  it('the owner uploads, the family sees and removes', async () => {
    await assertSucceeds(upload(as('ana'), 'ana', 'f1', 1000))
    await assertSucceeds(setDoc(doc(as('ana'), 'users/ana/files/f1/parts/0'), { data: 'abc' }))
    await assertSucceeds(getDoc(doc(as('ben'), 'users/ana/files/f1/parts/0')))
    await assertFails(getDoc(doc(as('dan'), 'users/ana/files/f1/parts/0')))
    await assertFails(remove(as('dan'), 'ana', 'f1', 1000))
    await assertSucceeds(remove(as('ben'), 'ana', 'f1', 1000))
  })
  it('nobody uploads into someone else’s folder', async () => {
    await assertFails(upload(as('ben'), 'ana', 'f1', 1000))
    await assertFails(upload(as('dan'), 'ana', 'f1', 1000))
  })
  it('the count cannot be skipped or faked', async () => {
    const db = as('ana')
    await assertFails(setDoc(doc(db, 'users/ana/files/f1'), { name: 'file', type: 'image/jpeg', size: 1000, parts: 1, created: 1, counted: true }))
    await assertFails(upload(db, 'ana', 'f1', 1000, 1))
    await assertSucceeds(upload(db, 'ana', 'f1', 1000))
    await assertFails(setDoc(doc(db, 'users/ana/meta/quota'), { bytes: 0, files: 0, lastFile: 'f1' }))
    await assertFails(deleteDoc(doc(db, 'users/ana/meta/quota')))
    await assertFails(deleteDoc(doc(db, 'users/ana/files/f1')))
    // removed properly, then put back under the same name without counting it
    await assertSucceeds(remove(db, 'ana', 'f1', 1000))
    await assertFails(setDoc(doc(db, 'users/ana/files/f1'), { name: 'file', type: 'image/jpeg', size: 1000, parts: 1, created: 1, counted: true }))
  })
  it('files from before the count can still be removed', async () => {
    await seed(db => setDoc(doc(db, 'users/ana/files/old'), { type: 'image/jpeg', data: 'abc' }))
    await assertSucceeds(deleteDoc(doc(as('ana'), 'users/ana/files/old')))
  })
  it('stops at 250 MB in all, and at the pieces a file declared', async () => {
    await seed(db => setDoc(doc(db, 'users/ana/meta/quota'), { bytes: 250 * 1024 * 1024 - 500, files: 9, lastFile: 'x' }))
    await assertFails(upload(as('ana'), 'ana', 'f1', 1000))
    await assertSucceeds(upload(as('ana'), 'ana', 'f2', 400))
    await assertFails(setDoc(doc(as('ana'), 'users/ana/files/f2/parts/1'), { data: 'abc' }))
  })
})

describe('families', () => {
  const join = (db: Firestore, uid: string, code: string, fid = 'ana') => {
    const b = writeBatch(db)
    b.update(doc(db, `families/${fid}`), { members: arrayUnion(uid), [`names.${uid}`]: 'New', joinCode: code })
    b.set(doc(db, `users/${uid}/meta/family`), { fid })
    return b.commit()
  }
  it('only members see it', async () => {
    await assertSucceeds(getDoc(doc(as('ben'), 'families/ana')))
    await assertFails(getDoc(doc(as('dan'), 'families/ana')))
  })
  it('anyone starts one of their own, with only themselves in it', async () => {
    const start = (members: string[]) => {
      const db = as('dan')
      const b = writeBatch(db)
      b.set(doc(db, 'families/dan'), { members, names: { dan: 'Dan' }, owner: 'dan', created: 1 })
      b.set(doc(db, 'users/dan/meta/family'), { fid: 'dan' })
      return b.commit()
    }
    await assertFails(start(['dan', 'ana'])) // would open Ana's cars to Dan
    await assertSucceeds(start(['dan']))
  })
  it('joining takes a valid invite to this family', async () => {
    await seed(async db => {
      await setDoc(doc(db, `invites/${CODE}`), invite('ana', 'ana'))
      await setDoc(doc(db, 'invites/EXPIRED234'), invite('ana', 'ana', Date.now() - 1000))
      await setDoc(doc(db, 'families/eli'), { members: ['eli'], names: { eli: 'Eli' }, owner: 'eli', created: 1 })
      await setDoc(doc(db, 'invites/ELSEWHERE2'), invite('eli', 'eli'))
    })
    const db = as('dan')
    await assertFails(join(db, 'dan', 'NOSUCHCODE'))
    await assertFails(join(db, 'dan', 'EXPIRED234'))
    await assertFails(join(db, 'dan', 'ELSEWHERE2'))
    await assertFails(getDoc(doc(db, 'users/ana/cars/car1')))
    await assertSucceeds(join(db, 'dan', CODE))
    await assertSucceeds(getDoc(doc(db, 'users/ana/cars/car1')))
  })
  it('an invite brings in only the person using it', async () => {
    await seed(db => setDoc(doc(db, `invites/${CODE}`), invite('ana', 'ana')))
    await assertFails(updateDoc(doc(as('dan'), 'families/ana'), { members: arrayUnion('dan', 'eli'), 'names.dan': 'Dan', joinCode: CODE }))
    await assertFails(updateDoc(doc(as('dan'), 'families/ana'), { members: ['dan'], 'names.dan': 'Dan', joinCode: CODE }))
  })
  it('whoever leaves no longer reaches the cars', async () => {
    const db = as('ben')
    const b = writeBatch(db)
    b.update(doc(db, 'families/ana'), { members: arrayRemove('ben'), 'names.ben': deleteField() })
    b.delete(doc(db, 'users/ben/meta/family'))
    await assertSucceeds(b.commit())
    await assertFails(getDoc(doc(db, 'users/ana/cars/car1')))
  })
  it('only its creator removes others or deletes it, and nobody takes it over', async () => {
    const ben = doc(as('ben'), 'families/ana')
    await assertFails(updateDoc(ben, { members: arrayRemove('ana'), 'names.ana': deleteField() }))
    await assertFails(updateDoc(ben, { owner: 'ben' }))
    await assertFails(deleteDoc(ben))
    const ana = doc(as('ana'), 'families/ana')
    await assertSucceeds(updateDoc(ana, { members: arrayRemove('ben'), 'names.ben': deleteField() }))
    await assertSucceeds(deleteDoc(ana))
  })
  it('members rename the family and themselves, not each other', async () => {
    const ben = doc(as('ben'), 'families/ana')
    await assertSucceeds(updateDoc(ben, { title: 'Ours' }))
    await assertSucceeds(updateDoc(ben, { 'names.ben': 'Benny' }))
    await assertFails(updateDoc(ben, { 'names.ana': 'x' }))
    await assertFails(updateDoc(doc(as('dan'), 'families/ana'), { title: 'x' }))
  })
})

describe('invites', () => {
  it('made by a member, for up to 7 days, with a long code', async () => {
    await assertSucceeds(setDoc(doc(as('ben'), `invites/${CODE}`), invite('ana', 'ben')))
    await assertFails(setDoc(doc(as('dan'), 'invites/ABCDEFGHJ2'), invite('ana', 'dan')))
    await assertFails(setDoc(doc(as('ben'), 'invites/ABCDEFGHJ3'), invite('ana', 'ana')))
    await assertFails(setDoc(doc(as('ben'), 'invites/ABCDEFGHJ4'), invite('ana', 'ben', Date.now() + 8 * DAY)))
    await assertFails(setDoc(doc(as('ben'), 'invites/SHORT'), invite('ana', 'ben')))
  })
  it('opened by its code, never listed', async () => {
    await seed(db => setDoc(doc(db, `invites/${CODE}`), invite('ana', 'ana')))
    await assertSucceeds(getDoc(doc(as('dan'), `invites/${CODE}`)))
    await assertFails(getDocs(collection(as('dan'), 'invites')))
    await assertFails(getDoc(doc(nobody(), `invites/${CODE}`)))
  })
})
