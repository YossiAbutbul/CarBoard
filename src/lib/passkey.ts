import { fromB64, toB64, type VaultRecord } from './vault'

/*
 * Fingerprint / face unlock. A passkey's PRF extension turns the vault's salt into a secret that
 * only this passkey, after the phone recognised its owner, can give. That secret opens the vault,
 * so this is a real key and not just a screen in front of the code. No server takes part.
 */

/** Can this device make such a passkey? (Some can only be found out by trying.) */
export async function passkeySupported(): Promise<boolean> {
  try {
    if (!window.PublicKeyCredential || !(await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable())) return false
    const caps = (await (PublicKeyCredential as unknown as { getClientCapabilities?(): Promise<Record<string, boolean>> }).getClientCapabilities?.()) ?? {}
    return caps['extension:prf'] !== false
  } catch {
    return false
  }
}

/** The passkeys made on this site; the others cannot be used here. */
export const passkeysHere = (r: VaultRecord) => r.bio.filter(b => b.host === location.hostname)

const challenge = () => crypto.getRandomValues(new Uint8Array(32)) // nothing checks it: the secret is the proof
const descriptor = (id: string) => ({ type: 'public-key' as const, id: fromB64(id) })
type Prf = { enabled?: boolean; results?: { first?: BufferSource } }
const prfOf = (c: PublicKeyCredential) => (c.getClientExtensionResults() as { prf?: Prf }).prf
const bytes = (b: BufferSource): ArrayBuffer => (b instanceof ArrayBuffer ? b : (new Uint8Array(b.buffer, b.byteOffset, b.byteLength).slice().buffer as ArrayBuffer))

function friendly(e: unknown): never {
  const name = (e as { name?: string })?.name
  if (name === 'NotAllowedError' || name === 'AbortError') throw new Error('הזיהוי לא הושלם. אפשר לנסות שוב או להשתמש בסיסמה.')
  if (name === 'InvalidStateError') throw new Error('הזיהוי כבר מופעל במכשיר הזה.')
  throw e
}

async function secretOf(ids: string[], salt: string) {
  const c = (await navigator.credentials.get({
    publicKey: {
      challenge: challenge(),
      allowCredentials: ids.map(descriptor),
      userVerification: 'required',
      extensions: { prf: { eval: { first: fromB64(salt) } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null
  const first = c && prfOf(c)?.results?.first
  if (!c || !first) throw new Error('המכשיר הזה לא תומך בפתיחה כזו. השתמשו בסיסמה.')
  return { id: toB64(c.rawId), secret: bytes(first) }
}

/** Asks for the fingerprint or face; gives the secret of the passkey that answered. */
export const askPasskeySecret = (r: VaultRecord) => secretOf(passkeysHere(r).map(b => b.id), r.salt).catch(friendly)

/** Makes a passkey for this vault on this device, and gives its secret. */
export async function makePasskey(r: VaultRecord) {
  try {
    const c = (await navigator.credentials.create({
      publicKey: {
        challenge: challenge(),
        rp: { name: 'CarBoard' },
        user: { id: fromB64(r.kid), name: 'CarBoard · קוד הרכב', displayName: 'CarBoard · קוד הרכב' },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        excludeCredentials: passkeysHere(r).map(b => descriptor(b.id)),
        authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'required', userVerification: 'required' },
        extensions: { prf: { eval: { first: fromB64(r.salt) } } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null
    const prf = c && prfOf(c)
    if (!c || !(prf?.enabled || prf?.results?.first)) throw new Error('המכשיר הזה לא תומך בפתיחה כזו. הסיסמה ממשיכה לעבוד.')
    const id = toB64(c.rawId)
    // some devices give the secret only when the passkey is used, so it is used once right away
    return prf.results?.first ? { id, secret: bytes(prf.results.first) } : await secretOf([id], r.salt)
  } catch (e) {
    return friendly(e)
  }
}
