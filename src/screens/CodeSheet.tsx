import { useEffect, useState, type FormEvent } from 'react'
import type { Car } from '../types'
import { Sheet } from '../components/ui'
import { Icon, type IconName } from '../components/Icon'
import { ConfirmButton } from '../components/ConfirmButton'
import { useApp } from '../data/AppData'
import { localStore } from '../data/localStore'
import { shareWithFamily, withShareKey } from '../data/share'
import { userMessage } from '../lib/errors'
import { keepKeyboard } from '../lib/keyboard'
import { askPasskeySecret, makePasskey, passkeySupported, passkeysHere } from '../lib/passkey'
import {
  MAX_CODE,
  addPasskey,
  changePassword,
  createVault,
  dropCode,
  openWithPasskey,
  openWithPassword,
  pairLabel,
  passwordError,
  putNew,
  readCode,
  readShared,
  sealCode,
  type OpenVault,
  type VaultRecord,
} from '../lib/vault'

const SHOWN_FOR = 30 // seconds

type Step = 'loading' | 'failed' | 'new' | 'newpass' | 'locked' | 'edit' | 'shown' | 'manage' | 'password' | 'waiting'

/** The car's code (the immobiliser's): sealed on the device, opened by fingerprint, face or the
 * vault password. Whoever added the car sets it; everyone in their family opens it with their own password. */
export function CodeSheet({ car, onClose }: { car: Car; onClose(): void }) {
  const { store, family } = useApp()
  const mine = store.owns?.('cars', car.id) !== false
  const others = family ? family.members.filter(m => m.uid !== store.userId) : []
  const owner = others.find(m => m.uid === car.owner)?.name || 'מי שהוסיף את הרכב'
  const [step, setStep] = useState<Step>('loading')
  const [record, setRecord] = useState<VaultRecord | null>(null)
  const [open, setOpen] = useState<OpenVault | null>(null) // the key: only while the code is shown or edited
  const [shown, setShown] = useState('') // the code itself
  const [code, setCode] = useState('')
  const [pass, setPass] = useState('')
  const [again, setAgain] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [canPasskey, setCanPasskey] = useState(false)
  const [byPassword, setByPassword] = useState(true) // opened by password: offer the fingerprint for next time
  const [typing, setTyping] = useState(false) // the password instead of the fingerprint
  const [left, setLeft] = useState(SHOWN_FOR) // seconds until the code hides
  const [guest, setGuest] = useState<VaultRecord | null>(null) // left from guest mode, holding this car's code

  const lock = () => {
    setOpen(null)
    setShown('')
    setPass('')
    setAgain('')
    setTyping(false)
    setStep('locked')
  }

  const load = async () => {
    setStep('loading')
    try {
      // both first, so the sheet opens on the right step and nothing jumps
      const [r, can] = await Promise.all([store.vault.load(), Promise.race([passkeySupported(), new Promise<boolean>(done => setTimeout(() => done(false), 1500))])])
      setCanPasskey(can)
      setRecord(r)
      if (mine && store.mode === 'cloud' && !r?.codes[car.id]) {
        const left = await localStore.vault.load().catch(() => null)
        if (left?.codes[car.id]) setGuest(left)
      }
      setStep(r ? 'locked' : mine ? 'new' : 'newpass')
    } catch (e) {
      setErr(userMessage(e))
      setStep('failed')
    }
  }
  useEffect(() => {
    void load()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Shown for half a minute, and never once the app is out of sight.
  useEffect(() => {
    if (step !== 'shown') return
    const end = Date.now() + SHOWN_FOR * 1000
    setLeft(SHOWN_FOR)
    const t = setInterval(() => {
      const s = Math.ceil((end - Date.now()) / 1000)
      if (s <= 0) lock()
      else setLeft(s)
    }, 250)
    return () => clearInterval(t)
  }, [step])
  useEffect(() => {
    if (step !== 'shown' && step !== 'manage' && step !== 'waiting') return
    const onHide = () => document.visibilityState === 'hidden' && lock()
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [step])

  const goTo = (s: Step) => {
    setErr(null)
    setNote(null)
    if (s !== 'shown') setShown('')
    setStep(s)
  }
  const run = async (f: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setErr(null)
    setNote(null)
    try {
      await f()
    } catch (e) {
      setErr(userMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const submit = (f: () => Promise<void>) => (e: FormEvent) => {
    e.preventDefault()
    void run(f)
  }

  /** The vault is open: show this car's code, or ask for it when there is none yet. */
  async function enter(opened: OpenVault, withPassword: boolean) {
    let v = opened
    let c: string | null
    if (mine) c = await readCode(v, car.id)
    else {
      v = await withShareKey(store, v)
      c = await readShared(v, await store.share!.from(car.owner!), car.id, pairLabel(car.owner!, store.userId!))
    }
    // an open vault is also when the family's copies of my codes are brought up to date
    // (with nobody left in it, only to take back what they had)
    if (store.share) void (others.length ? withShareKey(store, v) : Promise.resolve(v)).then(w => shareWithFamily(store, w, others.map(m => m.uid))).catch(() => {}) // offline: next time
    setOpen(v)
    setRecord(v.record)
    setByPassword(withPassword)
    setPass('')
    setAgain('')
    if (c === null) setStep(mine ? 'edit' : 'waiting')
    else {
      setCode('')
      setShown(c)
      setStep('shown')
    }
  }
  const cleanCode = () => {
    const c = code.trim()
    if (!c) throw new Error('צריך להקליד את הקוד')
    return c
  }
  const newPassword = () => {
    const bad = passwordError(pass)
    if (bad) throw new Error(bad)
    if (pass !== again) throw new Error('הסיסמאות לא זהות')
    return pass
  }
  /** The code is saved in this vault now: the copy left from guest mode is not needed. */
  const dropGuest = async () => {
    if (!guest) return
    setGuest(null)
    await localStore.vault.change(dropCode(car.id)).catch(() => {})
  }

  const toPassword = async () => {
    cleanCode()
    goTo('newpass')
  }
  const create = async () => {
    if (!mine) {
      const v = await createVault(newPassword())
      await store.vault.change(putNew(v.record))
      return enter(v, true)
    }
    const c = cleanCode()
    const v = await createVault(newPassword())
    const full = (await sealCode(v, car.id, c))(v.record)!
    await store.vault.change(putNew(full))
    await dropGuest()
    await enter({ key: v.key, record: full }, true)
  }
  const unlockPassword = async () => {
    if (!pass) throw new Error('צריך להקליד את הסיסמה')
    await enter({ record: record!, key: await openWithPassword(record!, pass) }, true)
  }
  const unlockPasskey = async () => {
    const { id, secret } = await askPasskeySecret(record!)
    await enter({ record: record!, key: await openWithPasskey(record!, id, secret) }, false)
  }
  const saveCode = async () => {
    const next = await store.vault.change(await sealCode(open!, car.id, cleanCode()))
    await dropGuest()
    await enter({ key: open!.key, record: next! }, byPassword)
  }
  const enrol = async () => {
    const v = open!
    const { id, secret } = await makePasskey(v.record)
    const next = await store.vault.change(await addPasskey(v, id, secret, location.hostname))
    setRecord(next)
    setOpen(o => o && { ...o, record: next! }) // locked meanwhile: stays locked
    setByPassword(false)
    setNote('מעכשיו אפשר לפתוח בטביעת אצבע או בזיהוי פנים.')
  }
  const savePassword = async () => {
    const next = await store.vault.change(await changePassword(open!, newPassword()))
    await enter({ key: open!.key, record: next! }, byPassword)
    setNote('הסיסמה הוחלפה.')
  }
  const removeCode = async () => {
    setRecord(await store.vault.change(dropCode(car.id)))
    await store.share?.drop(car.id).catch(() => {}) // failed: the next opening takes it out
    onClose()
  }
  const reset = async () => {
    await store.vault.change(() => null)
    await store.share?.clear().catch(() => {})
    setOpen(null)
    setRecord(null)
    setPass('')
    setCode('')
    setTyping(false)
    setStep(mine ? 'new' : 'newpass')
  }
  const fromGuest = async () => {
    const key = await openWithPassword(guest!, pass)
    setCode((await readCode({ record: guest!, key }, car.id)) ?? '')
    setPass('')
    setNote('הקוד הועתק לשדה. נשאר לשמור.')
  }

  const codeField = (
    <>
      <input
        id="car-code"
        autoFocus
        aria-label="קוד הרכב"
        aria-describedby="car-code-hint"
        dir="ltr"
        placeholder="12345*"
        className="in code-in"
        inputMode="tel"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        maxLength={MAX_CODE}
        value={code}
        onChange={e => setCode(e.target.value)}
      />
      {/* only what is usual: any code can be saved */}
      <div className="hint code-hint" id="car-code-hint">
        בדרך כלל 5 ספרות וכוכבית בסוף
      </div>
    </>
  )
  const passField = (label: string, value: string, set: (s: string) => void, auto: 'new-password' | 'current-password', focus = false) => (
    <label className="lbl">
      {label}
      <input className="in" style={{ marginTop: 6 }} type="password" dir="ltr" autoFocus={focus} autoComplete={auto} value={value} onChange={e => set(e.target.value)} />
    </label>
  )
  const newPasswordFields = (
    <>
      {passField('סיסמת הכספת', pass, setPass, 'new-password', true)}
      {passField('שוב, לוודא', again, setAgain, 'new-password')}
      <div className="hint">לפחות 8 תווים, לא רק ספרות</div>
    </>
  )
  const go = (label: string) => (
    <div className="sheet-foot">
      {err && (
        <div className="err" role="alert">
          {err}
        </div>
      )}
      <button type="submit" className="btn pri" disabled={busy} {...keepKeyboard}>
        {busy ? <span className="spin" /> : label}
      </button>
    </div>
  )
  const hasPasskey = canPasskey && record !== null && passkeysHere(record).length > 0
  const hasCode = !mine || Boolean(record?.codes[car.id]) // the family's: known only once opened
  // steps with a form show what is wrong right above their button
  const typed = step === 'new' || step === 'newpass' || step === 'edit' || step === 'password' || (step === 'locked' && (typing || !hasPasskey))
  /** The top of a step, centred: an icon, what this is, and a line under it. */
  const head = (icon: IconName, title: string, text: string) => (
    <div className="code-head">
      <span className="code-ic">
        <Icon name={icon} />
      </span>
      <b>{title}</b>
      <p>{text}</p>
    </div>
  )

  return (
    <Sheet title="קוד הרכב" onClose={onClose} dirty={(step === 'new' || step === 'newpass' || step === 'edit') && Boolean(code.trim())}>
      <div className="card code-sheet">
        {step === 'loading' && (
          <div className="code-head">
            <span className="spin" />
          </div>
        )}

        {step === 'failed' && (
          <button className="btn" onClick={() => { setErr(null); void load() }}>
            נסו שוב
          </button>
        )}

        {step === 'new' && (
          <form onSubmit={submit(toPassword)}>
            {head('key', 'מה הקוד?', car.name)}
            {codeField}
            {go('המשך')}
          </form>
        )}

        {step === 'newpass' && (
          <form onSubmit={submit(create)}>
            {mine
              ? head('lock', 'סיסמה לכספת', 'רק איתה אפשר לפתוח את הקוד. אי אפשר לשחזר אותה, אז כדאי לשמור אותה במקום בטוח.')
              : head('lock', 'בחירת סיסמה משלך', 'איתה פותחים כאן את הקודים של רכבי המשפחה. אי אפשר לשחזר אותה, אז כדאי לשמור אותה במקום בטוח.')}
            {newPasswordFields}
            {go(mine ? 'הצפנה ושמירה' : 'שמירת הסיסמה')}
            {mine && (
              <button type="button" className="test-link" onClick={() => goTo('new')}>
                חזרה לקוד
              </button>
            )}
          </form>
        )}

        {step === 'locked' && (
          <>
            {head(hasPasskey && !typing ? 'finger' : 'lock', hasCode ? 'הקוד נעול' : 'עוד אין קוד לרכב הזה', hasCode ? car.name : 'פתחו את הכספת כדי להוסיף אותו')}
            {hasPasskey && !typing ? (
              <>
                <button className="btn pri" disabled={busy} onClick={() => void run(unlockPasskey)}>
                  {busy ? <span className="spin" /> : hasCode ? 'הצגת הקוד' : 'פתיחת הכספת'}
                </button>
                <button className="test-link" onClick={() => { setErr(null); setTyping(true) }}>
                  שימוש בסיסמה
                </button>
              </>
            ) : (
              <>
                <form onSubmit={submit(unlockPassword)}>
                  {passField('סיסמת הכספת', pass, setPass, 'current-password', true)}
                  {go(hasCode ? 'הצגת הקוד' : 'פתיחת הכספת')}
                </form>
                <ConfirmButton
                  className="test-link"
                  question="לאפס את הכספת?"
                  detail={`הקודים של הרכבים שהוספת יימחקו, ואי אפשר לשחזר אותם. אחר כך אפשר להקליד אותם מחדש עם סיסמה חדשה.${others.length ? ' קודים של רכבים שבני המשפחה הוסיפו לא יימחקו: הם יחזרו אחרי שיפתחו אותם שוב אצלם.' : ''}`}
                  confirmLabel="מחיקת הקודים"
                  onConfirm={() => run(reset)}
                >
                  שכחתי את הסיסמה
                </ConfirmButton>
              </>
            )}
          </>
        )}

        {step === 'waiting' && (
          <>
            {head('lock', 'הקוד עוד לא הגיע אליך', `הוא יגיע אחרי שייפתח פעם אחת באפליקציה אצל ${owner}, או יתווסף שם אם עוד אין קוד. אחר כך הוא ייפתח כאן עם הסיסמה שלך.`)}
            <button className="btn pri" disabled={busy} onClick={() => void run(() => enter(open!, byPassword))}>
              {busy ? <span className="spin" /> : 'בדיקה שוב'}
            </button>
          </>
        )}

        {step === 'edit' && (
          <form onSubmit={submit(saveCode)}>
            {head('key', hasCode ? 'מה הקוד החדש?' : 'מה הקוד?', car.name)}
            {codeField}
            {go('הצפנה ושמירה')}
          </form>
        )}

        {step === 'edit' && guest && !code && (
          <form onSubmit={submit(fromGuest)}>
            <div className="code-or">הקוד של הרכב הזה נשמר במכשיר עוד במצב אורח. הסיסמה מאז תעביר אותו לכאן.</div>
            {passField('הסיסמה ממצב אורח', pass, setPass, 'current-password')}
            <button type="submit" className="btn" disabled={busy}>
              העברת הקוד
            </button>
          </form>
        )}

        {step === 'shown' && (
          <>
            <div className="code-show">
              <span>{car.name}</span>
              <b className={shown.length > 8 ? 'long' : ''} dir="ltr">
                {shown}
              </b>
              <small>יוסתר בעוד {left} שנ׳</small>
            </div>
            {mine && others.length > 0 && <div className="hint code-msg">גם בני המשפחה יכולים לפתוח אותו, כל אחד עם הסיסמה שלו.</div>}
            {canPasskey && byPassword && (
              <button className="btn" disabled={busy} onClick={() => void run(enrol)}>
                <Icon name="finger" /> בפעם הבאה בטביעת אצבע או פנים
              </button>
            )}
            <div className="code-links">
              <button onClick={lock}>הסתרה</button>
              <button onClick={() => goTo('manage')}>
                <Icon name="settings" /> ניהול
              </button>
            </div>
          </>
        )}

        {step === 'manage' && (
          <>
            <div className="code-menu">
              {mine && (
                <button onClick={() => goTo('edit')}>
                  <Icon name="edit" /> החלפת הקוד
                </button>
              )}
              <button onClick={() => goTo('password')}>
                <Icon name="lock" /> החלפת הסיסמה
              </button>
              {mine && (
                <ConfirmButton className="danger" question="למחוק את הקוד?" detail={`הקוד של ${car.name} יימחק. אי אפשר לשחזר אותו.`} onConfirm={() => run(removeCode)}>
                  <Icon name="trash" /> מחיקת הקוד
                </ConfirmButton>
              )}
            </div>
            <button className="test-link" onClick={() => void run(() => enter(open!, byPassword))}>
              חזרה לקוד
            </button>
          </>
        )}

        {step === 'password' && (
          <form onSubmit={submit(savePassword)}>
            {head('lock', 'סיסמה חדשה', 'הסיסמה הישנה תפסיק לעבוד')}
            {newPasswordFields}
            {go('החלפת הסיסמה')}
          </form>
        )}

        {note && (
          <div className="hint code-msg" role="status">
            {note}
          </div>
        )}
        {err && !typed && (
          <div className="err code-msg" role="alert">
            {err}
          </div>
        )}
      </div>
    </Sheet>
  )
}
