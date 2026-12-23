/*
 * The car codes' vault. Everything here runs on the device: the store only ever sees the sealed
 * record below. One random key seals every code; that key is itself sealed once under the vault
 * password, and once more under each passkey (fingerprint or face), so either can open it.
 * Nobody can open a vault without one of them, us included.
 */

export interface Sealed {
  iv: string // base64
  data: string // base64
}
export interface VaultRecord {
  v: 1
  kid: string // this vault's id: a code sealed for one vault never lands in another
  salt: string // what every passkey is asked to turn into a secret
  pass: Sealed & { salt: string; iters: number }
  bio: (Sealed & { id: string; host: string })[] // a passkey works only on the site it was made on
  codes: Record<string, Sealed> // by car id
}
/** A vault's record and the key that opens it. The key lives in memory only, while the sheet is open. */
export interface OpenVault {
  record: VaultRecord
  key: CryptoKey
}

const ITERS = 600_000 // PBKDF2-SHA256, as OWASP advises
const PAD = 128 // every code is sealed at one length, so the record does not tell how long it is
export const MAX_CODE = 32
export const MIN_PASSWORD = 8

const utf8 = (s: string) => new TextEncoder().encode(s)
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n))
export const toB64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b)))
export const fromB64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0))

const keyLabel = (kid: string) => utf8(`carboard:key:${kid}`)
const codeLabel = (kid: string, carId: string) => utf8(`carboard:code:${kid}:${carId}`)

/** What is wrong with a new vault password, or null. The record can be guessed at offline, so a short PIN will not do. */
export function passwordError(p: string): string | null {
  if (p.length < MIN_PASSWORD) return `הסיסמה צריכה לפחות ${MIN_PASSWORD} תווים`
  if (/^\d+$/.test(p)) return 'רק ספרות קל לנחש. הוסיפו אותיות.'
  if (new Set(p).size < 4) return 'הסיסמה פשוטה מדי'
  return null
}

async function passwordKey(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
  const base = await crypto.subtle.importKey('raw', utf8(password.normalize('NFKC')), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['wrapKey', 'unwrapKey'])
}
async function passkeyKey(secret: ArrayBuffer, kid: string) {
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: keyLabel(kid) }, base, { name: 'AES-GCM', length: 256 }, false, ['wrapKey', 'unwrapKey'])
}

async function sealKey(key: CryptoKey, under: CryptoKey, kid: string): Promise<Sealed> {
  const iv = random(12)
  return { iv: toB64(iv), data: toB64(await crypto.subtle.wrapKey('raw', key, under, { name: 'AES-GCM', iv, additionalData: keyLabel(kid) })) }
}
// extractable, so it can be sealed again under a new password or another passkey
const openKey = (s: Sealed, under: CryptoKey, kid: string) =>
  crypto.subtle.unwrapKey('raw', fromB64(s.data), under, { name: 'AES-GCM', iv: fromB64(s.iv), additionalData: keyLabel(kid) }, 'AES-GCM', true, ['encrypt', 'decrypt'])

async function sealPassword(key: CryptoKey, password: string, kid: string): Promise<VaultRecord['pass']> {
  const salt = random(16)
  return { ...(await sealKey(key, await passwordKey(password, salt, ITERS), kid)), salt: toB64(salt), iters: ITERS }
}

export async function createVault(password: string): Promise<OpenVault> {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])
  const kid = toB64(random(16))
  return { key, record: { v: 1, kid, salt: toB64(random(32)), pass: await sealPassword(key, password, kid), bio: [], codes: {} } }
}

export async function openWithPassword(r: VaultRecord, password: string): Promise<CryptoKey> {
  const under = await passwordKey(password, fromB64(r.pass.salt), r.pass.iters)
  try {
    return await openKey(r.pass, under, r.kid)
  } catch {
    throw new Error('הסיסמה לא נכונה')
  }
}

export async function openWithPasskey(r: VaultRecord, id: string, secret: ArrayBuffer): Promise<CryptoKey> {
  const entry = r.bio.find(b => b.id === id)
  if (!entry) throw new Error('הזיהוי הזה כבר לא פותח את הקוד. השתמשו בסיסמה.')
  return openKey(entry, await passkeyKey(secret, r.kid), r.kid)
}

/** The same vault: a change made against one that was reset meanwhile (on another device) must not go in. */
function same(cur: VaultRecord | null, kid: string): VaultRecord {
  if (cur?.kid !== kid) throw new Error('הכספת השתנתה במכשיר אחר. סגרו ופתחו שוב.')
  return cur
}

/*
 * Changes: each seals what it needs first, and returns a function that puts it into whatever the
 * record is at the moment of writing, so two devices never write over each other.
 */
export type Change = (cur: VaultRecord | null) => VaultRecord | null

export const putNew =
  (r: VaultRecord): Change =>
  cur => {
    if (cur) throw new Error('כבר יש כספת בחשבון הזה. סגרו ופתחו שוב.')
    return r
  }

export async function sealCode({ record, key }: OpenVault, carId: string, code: string): Promise<Change> {
  const plain = new Uint8Array(PAD)
  const bytes = utf8(code)
  if (!bytes.length || bytes.length > PAD) throw new Error('הקוד ארוך מדי')
  plain.set(bytes)
  const iv = random(12)
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: codeLabel(record.kid, carId) }, key, plain)
  const sealed = { iv: toB64(iv), data: toB64(data) }
  return cur => {
    const c = same(cur, record.kid)
    return { ...c, codes: { ...c.codes, [carId]: sealed } }
  }
}

export async function readCode({ record, key }: OpenVault, carId: string): Promise<string | null> {
  const s = record.codes[carId]
  if (!s) return null
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(s.iv), additionalData: codeLabel(record.kid, carId) }, key, fromB64(s.data))
  return new TextDecoder().decode(plain).replace(/\0+$/, '')
}

export async function addPasskey({ record, key }: OpenVault, id: string, secret: ArrayBuffer, host: string): Promise<Change> {
  const entry = { id, host, ...(await sealKey(key, await passkeyKey(secret, record.kid), record.kid)) }
  return cur => {
    const c = same(cur, record.kid)
    return { ...c, bio: [...c.bio.filter(b => b.id !== id), entry].slice(-10) }
  }
}

export async function changePassword({ record, key }: OpenVault, password: string): Promise<Change> {
  const pass = await sealPassword(key, password, record.kid)
  return cur => ({ ...same(cur, record.kid), pass })
}

/** Takes a car's code out. The record itself comes back when there was none, so nothing is written. */
export const dropCode =
  (carId: string): Change =>
  cur => {
    if (!cur?.codes[carId]) return cur
    const { [carId]: _gone, ...codes } = cur.codes
    void _gone
    return { ...cur, codes }
  }
