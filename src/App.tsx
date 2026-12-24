import { Suspense, useEffect, useRef, useState } from 'react'
import { addDays, todayIso } from './lib/dates'
import { userMessage } from './lib/errors'
import { ErrorBanner, ErrorPage } from './components/ErrorPage'
import { onAuthStateChanged, type User } from 'firebase/auth'
import type { Car, CarDocument, Fuel, Item, ItemKind, ServiceRecord } from './types'
import { AppDataProvider, useApp } from './data/AppData'
import { localStore } from './data/localStore'
import type { Store } from './data/store'
import { auth, cloud, cloudEnabled, finishRedirect, rememberSignedIn, returningFromRedirect, signInWithGoogle } from './data/firebase'
import { Icon, type IconName } from './components/Icon'
import { Splash, sinceStart } from './components/Chrome'
import { GoogleMark } from './components/GoogleMark'
import { Scene } from './components/Scene'
import { Brand } from './components/Brand'
import { isGuest, moveGuestData, setGuest } from './data/guest'
import { HomeScreen } from './screens/HomeScreen'
import { markSummarySeen, summaryDue } from './lib/summaryDue'
import { kmAskDue, markKmAsked } from './lib/kmAsk'
import { later } from './lib/later'
import { useWide } from './lib/wide'
import { IconDial } from './components/Scene'
import { getLocalName, loadCloudName, saveCloudName, storeLocalName } from './lib/profile'
import { CarFix, ExtraCar, Intro, Ready, Tour } from './screens/Onboarding'
import { isOnboarded, markOnboarded } from './lib/onboarded'
import { setExitHint, startBackHandling, useBackLayer } from './lib/back'
import { ask, askText } from './components/Dialog'

// Everything but the home screen loads after it (see preload in Main)
const ServicesScreen = later(() => import('./screens/ServicesScreen').then(m => m.ServicesScreen))
const PriceScreen = later(() => import('./screens/PriceScreen').then(m => m.PriceScreen))
const DocumentsScreen = later(() => import('./screens/DocumentsScreen').then(m => m.DocumentsScreen))
const FuelScreen = later(() => import('./screens/FuelScreen').then(m => m.FuelScreen))
const FuelSheet = later(() => import('./screens/FuelSheet').then(m => m.FuelSheet))
const OdometerSheet = later(() => import('./screens/OdometerSheet').then(m => m.OdometerSheet))
const ServiceSheet = later(() => import('./screens/ServiceSheet').then(m => m.ServiceSheet))
const ItemSheet = later(() => import('./screens/ItemSheet').then(m => m.ItemSheet))
const DocumentSheet = later(() => import('./screens/DocumentSheet').then(m => m.DocumentSheet))
const CarSheet = later(() => import('./screens/CarSheet').then(m => m.CarSheet))
const ScheduleSheet = later(() => import('./screens/ScheduleSheet').then(m => m.ScheduleSheet))
const CodeSheet = later(() => import('./screens/CodeSheet').then(m => m.CodeSheet))
const CarsDrawer = later(() => import('./screens/Drawers').then(m => m.CarsDrawer))
const CarsPane = later(() => import('./screens/Drawers').then(m => m.CarsPane))
const SettingsDrawer = later(() => import('./screens/Drawers').then(m => m.SettingsDrawer))
const MonthSummarySheet = later(() => import('./components/MonthSummary').then(m => m.MonthSummarySheet))
const KmPrompt = later(() => import('./components/KmPrompt').then(m => m.KmPrompt))
const LATER = [ServicesScreen, PriceScreen, DocumentsScreen, FuelScreen, FuelSheet, OdometerSheet, ServiceSheet, ItemSheet, DocumentSheet, CarSheet, ScheduleSheet, CodeSheet, CarsDrawer, CarsPane, SettingsDrawer, MonthSummarySheet, KmPrompt]

// first-run screens shown after the first car exists (no tab bar, no PC layout on them)
const FIRST_RUN: string[] = ['name', 'car', 'ready', 'more', 'edit']

export type SheetState =
  | { t: 'odo' }
  | { t: 'service'; kind?: ItemKind; record?: ServiceRecord }
  | { t: 'item'; item?: Item }
  | { t: 'doc'; doc?: CarDocument }
  | { t: 'car'; car?: Car }
  | { t: 'fuel'; record?: Fuel }
  | { t: 'schedule' }
  | { t: 'code'; car: Car }
export type OpenSheet = (s: SheetState) => void
type Tab = 'home' | 'services' | 'fuel' | 'docs' | 'price'

let opening: { userId: string; store: Promise<Store> } | null = null
/** The account's store. A guest who signs in takes their cars along, before anything is shown. */
function openAccount(userId: string) {
  if (opening?.userId === userId) return opening.store
  const store = cloud().then(async ({ firebaseStore }) => {
    const s = firebaseStore(userId)
    if (isGuest()) await moveGuestData(s).catch(e => console.error('moving guest data failed', e))
    return s
  })
  return (opening = { userId, store }).store
}

export default function App() {
  const [user, setUser] = useState<User | null>(null)
  const [authReady, setAuthReady] = useState(!cloudEnabled)
  const [guest, setGuestState] = useState(isGuest)
  // back from Google's page (redirect sign-in): the loading screen until the result is in
  const [redirecting, setRedirecting] = useState(returningFromRedirect)
  useEffect(() => {
    if (redirecting) finishRedirect().catch(() => {}).finally(() => setRedirecting(false))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!auth) return
    return onAuthStateChanged(auth, u => {
      setUser(u)
      rememberSignedIn(Boolean(u))
      if (!u) opening = null // signed out: signing in again starts over (there may be guest cars to take along)
      setAuthReady(true)
    })
  }, [])

  const userId = user?.uid ?? null
  const [account, setAccount] = useState<Store | null>(null)
  const [failed, setFailed] = useState<unknown>(null)
  useEffect(() => {
    if (!userId) return
    let live = true
    openAccount(userId).then(
      s => {
        if (!live) return
        setGuestState(false)
        setAccount(s)
      },
      e => live && setFailed(e),
    )
    return () => {
      live = false
    }
  }, [userId])
  const store = !cloudEnabled ? localStore : account && account.userId === userId ? account : null

  if (userId && !store && failed)
    return <ErrorPage title="לא הצלחנו לטעון את האפליקציה" text="כדאי לבדוק את החיבור לאינטרנט ולנסות שוב." error={failed} action={{ label: 'נסו שוב', onClick: () => location.reload() }} />
  if (!authReady || (userId && !store) || (redirecting && !user)) return <Splash />
  if (!store && guest) {
    return (
      <AppDataProvider key="guest" store={localStore}>
        <Main email={null} accountName={null} guest />
      </AppDataProvider>
    )
  }
  if (!store)
    return (
      <Login
        onGuest={() => {
          setGuest(true)
          setGuestState(true)
        }}
      />
    )
  return (
    <AppDataProvider key={userId ?? 'local'} store={store}>
      <Main email={user?.email ?? null} accountName={user?.displayName ?? null} />
    </AppDataProvider>
  )
}

function Main({ email, accountName, guest = false }: { email: string | null; accountName: string | null; guest?: boolean }) {
  // The name the user typed (never the Google account's): on the device, and in the account when signed in.
  void accountName
  const [localName, setLocalName] = useState(getLocalName)
  const userName = localName.trim() || null
  const { car, loading, error, store: nameStore } = useApp()
  const uid = nameStore.mode === 'cloud' ? nameStore.userId : undefined
  const saveName = (n: string) => {
    setLocalName(n)
    storeLocalName(n.trim())
    if (uid && n.trim()) saveCloudName(uid, n).catch(() => {})
  }
  // Signed in: the account's name wins (another device may have changed it). An account without
  // one takes the name this device already has, or asks for it once.
  const askedName = useRef(false)
  useEffect(() => {
    if (!uid) return
    let live = true
    loadCloudName(uid).then(async cloud => {
      if (!live || cloud === undefined) return
      if (cloud) {
        if (cloud !== getLocalName().trim()) {
          setLocalName(cloud)
          storeLocalName(cloud)
        }
        return
      }
      const here = getLocalName().trim()
      if (here) return void saveCloudName(uid, here).catch(() => {})
      // nothing anywhere: the first-run guide asks; someone past it is asked here, once
      if (!isOnboarded() || askedName.current) return
      askedName.current = true
      const n = await askText({ title: 'איך לקרוא לך?', text: 'השם מופיע בברכה ולבני המשפחה.', input: { value: '', placeholder: 'השם שלך' }, confirm: 'שמירה', cancel: 'אחר כך' })
      if (live && n?.trim()) saveName(n)
    })
    return () => {
      live = false
    }
  }, [uid]) // eslint-disable-line react-hooks/exhaustive-deps
  // a shared car link (?price=…) opens on מחירון
  const [tab, setTab] = useState<Tab>(() => {
    try {
      return sessionStorage.getItem('car-records:price') ? 'price' : 'home'
    } catch {
      return 'home'
    }
  })
  const [sheet, setSheet] = useState<SheetState | null>(null)
  const [drawer, setDrawer] = useState<null | 'cars' | 'settings'>(null)
  const close = () => setSheet(null)
  // The rest of the app, once the home screen's data is in: every tab and form then opens at once.
  useEffect(() => {
    if (loading) return
    const t = setTimeout(() => LATER.forEach(v => v.preload().catch(() => {})), 300)
    return () => clearTimeout(t)
  }, [loading])
  // Let the loading animation play once, even when local data loads instantly (counted from app start).
  const [splashDone, setSplashDone] = useState(() => sinceStart() >= 1100)
  useEffect(() => {
    const t = setTimeout(() => setSplashDone(true), Math.max(0, 1100 - sinceStart()))
    return () => clearTimeout(t)
  }, [])
  // a PC-sized window: an icon strip and a cars pane beside the page, no bottom bar, no drawer swipes
  const wide = useWide()
  const openCars = () => setDrawer('cars')
  const openSettings = () => setDrawer('settings')

  // First run: name and car (Intro), then a walk over the home screen (Tour).
  const [guide, setGuide] = useState<'intro' | 'name' | 'car' | 'ready' | 'more' | 'edit' | 'tour' | 'done'>(() => (isOnboarded() ? 'done' : 'intro'))
  const addingFromIntro = useRef(false)
  useEffect(() => {
    if (loading || (guide !== 'intro' && !addingFromIntro.current) || !car || ['ready', 'tour'].includes(guide)) return
    // a car added from the intro leads to the "all set" screen; someone who already has cars skips the guide
    if (addingFromIntro.current) {
      addingFromIntro.current = false // used once: the next car added (from the cars list) skips the guide
      setGuide('ready')
    } else {
      markOnboarded()
      setGuide('done')
    }
  }, [car, loading, guide])
  const endTour = () => {
    markOnboarded()
    setGuide('done')
  }
  const startTour = () => {
    setDrawer(null)
    setTab('home')
    window.scrollTo({ top: 0 })
    setTimeout(() => setGuide('tour'), 450) // let the drawer close and the page arrive
  }

  // The phone's back button: from another tab it goes home; at home, press twice to leave.
  // The monthly summary: opens by itself once at the start of a month (for the month that ended),
  // and from settings any time.
  const [summary, setSummary] = useState<string | null>(null)
  const summaryOpens = useRef(false)
  const { data: appData, visit } = useApp()
  useEffect(() => {
    if (loading || !splashDone || guide !== 'done' || !car) return
    const due = summaryDue(appData)
    if (!due) return
    markSummarySeen(due)
    summaryOpens.current = true
    const t = setTimeout(() => setSummary(due), 600) // after the home screen has settled
    return () => clearTimeout(t)
  }, [loading, splashDone, guide]) // eslint-disable-line react-hooks/exhaustive-deps

  // Once a week, on entering the app: a request to update the km of my own cars (a family member is asked
  // about theirs on their own phone). It waits for the next entry when something else is open.
  const [kmAsk, setKmAsk] = useState<Car[] | null>(null)
  useEffect(() => {
    if (loading || !splashDone || guide !== 'done' || (visit === 0 && summaryOpens.current)) return
    const cars = kmAskDue(appData, id => nameStore.owns?.('cars', id) !== false)
    if (!cars.length) return
    const t = setTimeout(() => {
      if (document.querySelector('.dialog-overlay, .overlay, .sheet, .drawer, .tour')) return
      markKmAsked() // when it shows, not when it is answered: closed or ignored, it is back in a week
      setKmAsk(cars)
    }, 600) // after the home screen has settled
    return () => clearTimeout(t)
  }, [loading, splashDone, guide, visit]) // eslint-disable-line react-hooks/exhaustive-deps

  const [exitHint, setExitHintShown] = useState(false)
  useEffect(() => {
    startBackHandling()
    setExitHint(setExitHintShown)
    return () => setExitHint(null)
  }, [])
  useBackLayer(Boolean(car) && tab !== 'home', () => setTab('home'))

  // A family invite (from a ?join= link): once signed in and loaded, ask to join.
  const { store, family, reload, data, actions } = useApp()

  // The test date comes from the registry. Once it is two weeks away or past, look again (at most
  // once a day per car): after a test the ministry moves it a year on, and the reminder follows.
  const checkedTests = useRef(false)
  useEffect(() => {
    if (loading || checkedTests.current) return
    checkedTests.current = true
    const soon = addDays(todayIso(), 14)
    for (const c of data.cars) {
      const test = data.items.find(i => i.car_id === c.id && i.kind === 'test')
      if (!c.plate || !test?.due_date || test.due_date > soon) continue
      const key = `car-records:test-check:${c.id}`
      try {
        if (localStorage.getItem(key) === todayIso()) continue
        localStorage.setItem(key, todayIso())
      } catch {
        // storage blocked: check anyway
      }
      actions.refreshTest(c.id).catch(() => {}) // offline or the registry is down: try again tomorrow
    }
  }, [loading]) // eslint-disable-line react-hooks/exhaustive-deps

  // Cars saved before the engine size and horsepower were kept: look each one up once, one at a
  // time. A car is marked done only once the registry answered (even with nothing, as for an
  // electric car's engine), so a failed look is tried again at the next start.
  const checkedSpecs = useRef(false)
  useEffect(() => {
    if (loading || checkedSpecs.current) return
    checkedSpecs.current = true
    const key = (id: string) => `car-records:spec-check:${id}`
    const done = (id: string) => {
      try {
        return localStorage.getItem(key(id)) === '1'
      } catch {
        return true // storage blocked: no way to remember, so do not look on every start
      }
    }
    const todo = data.cars.filter(c => c.plate && (c.engine_cc == null || c.hp == null) && !done(c.id))
    void (async () => {
      for (const c of todo) {
        try {
          await actions.fillSpec(c.id)
          localStorage.setItem(key(c.id), '1')
        } catch {
          // offline or the registry is down: next start
        }
      }
    })()
  }, [loading]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (loading || !store.family) return
    let code: string | null = null
    try {
      code = localStorage.getItem('car-records:join')
      localStorage.removeItem('car-records:join')
    } catch {
      return
    }
    if (!code) return
    const api = store.family
    const myName = userName || email?.split('@')[0] || 'בן משפחה'
    ;(async () => {
      const inv = await api.peek(code)
      if (!inv) return void ask({ title: 'ההזמנה לא תקפה', text: 'אולי פג תוקפה. בקשו קישור חדש.', confirm: 'הבנתי', cancel: 'סגירה' })
      if (family?.id === inv.family) return // already in it
      if (family && !(await ask({ title: 'אתם כבר במשפחה אחרת', text: `לעזוב אותה ולהצטרף למשפחה של ${inv.name}?`, confirm: 'מעבר', danger: true }))) return
      if (!family && !(await ask({ title: `להצטרף למשפחה של ${inv.name}?`, text: 'תראו את כל רכבי המשפחה ותוכלו לעדכן אותם.', confirm: 'הצטרפות' }))) return
      if (family) await api.leave()
      await api.join(code, myName)
      await reload()
    })().catch(e => ask({ title: 'ההצטרפות נכשלה', text: userMessage(e), confirm: 'הבנתי', cancel: 'סגירה' }))
  }, [loading, store, family, reload, userName, email])

  // Swipe in from a screen edge to open a drawer: from the right for the cars, from the left for settings.
  const canSwipe = Boolean(car) && !sheet && !drawer && guide === 'done' && !wide
  useEffect(() => {
    if (!canSwipe) return
    const EDGE = 28
    let start: { x: number; y: number; from: 'right' | 'left' } | null = null
    const down = (e: TouchEvent) => {
      const p = e.touches[0]
      start = p.clientX > window.innerWidth - EDGE ? { x: p.clientX, y: p.clientY, from: 'right' } : p.clientX < EDGE ? { x: p.clientX, y: p.clientY, from: 'left' } : null
    }
    const move = (e: TouchEvent) => {
      if (!start) return
      const p = e.touches[0]
      const dx = p.clientX - start.x
      if (Math.abs(p.clientY - start.y) > Math.abs(dx)) return (start = null) // a vertical scroll
      if (start.from === 'right' && dx < -50) setDrawer('cars')
      else if (start.from === 'left' && dx > 50) setDrawer('settings')
      else return
      start = null
    }
    const up = () => (start = null)
    window.addEventListener('touchstart', down, { passive: true })
    window.addEventListener('touchmove', move, { passive: true })
    window.addEventListener('touchend', up)
    return () => {
      window.removeEventListener('touchstart', down)
      window.removeEventListener('touchmove', move)
      window.removeEventListener('touchend', up)
    }
  }, [canSwipe])

  if (loading || !splashDone) return <Splash />
  // nothing loaded at all: a page with a way to try again (the technical part only in "copy details")
  if (error && !data.cars.length)
    return <ErrorPage title="לא הצלחנו לטעון את הנתונים" text={error} action={{ label: 'נסו שוב', onClick: () => void reload() }} />

  const desk = wide && Boolean(car) && !FIRST_RUN.includes(guide)
  const tabs = [
    ['home', 'car', 'הרכב'],
    ['services', 'service', 'טיפולים'],
    ['fuel', 'fuel', 'דלק'],
    ['docs', 'docs', 'מסמכים'],
    ['price', 'price', 'מחירון'],
  ] as [Tab, IconName, string][]
  const goTab = (id: Tab) => {
    setTab(id)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  return (
    <div className={`shell ${desk ? 'desk' : ''}`}>
      {desk && (
        <>
          {/* PC: a narrow strip with the sections, and the cars always in view beside it */}
          <nav className="rail" data-tour="nav">
            <span className="rail-mark" aria-hidden="true">
              <IconDial className="rail-dial" needle={-48} />
            </span>
            {tabs.map(([id, icon, label]) => (
              <button key={id} className={tab === id ? 'on' : ''} onClick={() => goTab(id)} aria-current={tab === id}>
                <Icon name={icon} />
                {label}
              </button>
            ))}
            <button className="rail-settings" onClick={openSettings} data-tour="settings">
              <Icon name="settings" />
              הגדרות
            </button>
          </nav>
          <Suspense fallback={<aside className="cars-pane" />}>
            <CarsPane open={setSheet} />
          </Suspense>
        </>
      )}
      {error && <ErrorBanner text={error} />}
      <div className="page" key={car && FIRST_RUN.includes(guide) ? guide : car ? tab : 'empty'}>
        <Suspense>
          {car && (guide === 'more' || guide === 'edit') ? (
            <ExtraCar key={guide} car={guide === 'edit' ? car : undefined} onDone={() => setGuide('ready')} />
          ) : car && guide === 'name' ? (
            <Intro name={userName ?? ''} onName={saveName} onAdding={() => {}} startAt={1} afterName={() => setGuide('car')} />
          ) : car && guide === 'car' ? (
            <CarFix car={car} name={userName ?? ''} onDone={() => setGuide('ready')} onBack={() => setGuide('name')} />
          ) : car && guide === 'ready' ? (
            <Ready
              name={userName ?? ''}
              car={car}
              onStart={() => {
                setTab('home')
                setGuide('tour')
              }}
              onSkip={endTour}
              onBack={() => setGuide('car')} // the car is saved already: back means fixing its details
              onAddAnother={() => setGuide('more')}
              onEdit={() => setGuide('edit')}
            />
          ) : !car ? (
            // no car: the first-run screens; someone who has been through them starts at the car step
            <Intro
              name={userName ?? ''}
              onName={saveName}
              startAt={guide === 'intro' ? 0 : 2}
              onAdding={() => {
                addingFromIntro.current = true
              }}
            />
          ) : tab === 'home' ? (
            <HomeScreen open={setSheet} openCars={openCars} openSettings={openSettings} userName={userName} />
          ) : tab === 'services' ? (
            <ServicesScreen open={setSheet} openCars={openCars} openSettings={openSettings} />
          ) : tab === 'fuel' ? (
            <FuelScreen open={setSheet} openCars={openCars} openSettings={openSettings} />
          ) : tab === 'docs' ? (
            <DocumentsScreen open={setSheet} openCars={openCars} openSettings={openSettings} />
          ) : (
            <PriceScreen openCars={openCars} openSettings={openSettings} />
          )}
        </Suspense>
      </div>

      {/* adding is a pill next to each list's title (no floating button over the content) */}

      {car && !FIRST_RUN.includes(guide) && !desk && (
        <nav className="nav" data-tour="nav">
          <div>
          {tabs.map(([id, icon, label]) => (
            <button key={id} className={tab === id ? 'on' : ''} onClick={() => goTab(id)}>
              <span className="ico">
                <Icon name={icon} />
              </span>
              {label}
            </button>
          ))}
          </div>
        </nav>
      )}

      <Suspense>
        {sheet?.t === 'odo' && <OdometerSheet onClose={close} />}
        {sheet?.t === 'service' && <ServiceSheet onClose={close} kind={sheet.kind} record={sheet.record} />}
        {sheet?.t === 'item' && (
          <ItemSheet item={sheet.item} onClose={close} onDone={it => setSheet({ t: 'service', kind: it.kind })} />
        )}
        {sheet?.t === 'doc' && <DocumentSheet doc={sheet.doc} onClose={close} />}
        {sheet?.t === 'fuel' && <FuelSheet record={sheet.record} onClose={close} />}
        {sheet?.t === 'car' && <CarSheet car={sheet.car} onClose={close} />}
        {sheet?.t === 'schedule' && <ScheduleSheet onClose={close} />}
        {sheet?.t === 'code' && <CodeSheet car={sheet.car} onClose={close} />}
        {drawer === 'cars' && <CarsDrawer open={setSheet} onClose={() => setDrawer(null)} />}
        {drawer === 'settings' && <SettingsDrawer email={email} guest={guest} name={localName} onName={saveName} onTour={startTour} onSummary={() => { setDrawer(null); setSummary('open') }} onClose={() => setDrawer(null)} />}
        {summary && <MonthSummarySheet onClose={() => setSummary(null)} />}
        {kmAsk && <KmPrompt cars={kmAsk} onClose={() => setKmAsk(null)} />}
      </Suspense>
      {exitHint && <div className="exit-hint">לחצו שוב על חזור כדי לצאת</div>}
      {guide === 'tour' && car && tab === 'home' && !sheet && <Tour name={userName ?? ''} onDone={endTour} />}
    </div>
  )
}


function Login({ onGuest }: { onGuest(): void }) {
  const [err, setErr] = useState<string | null>(null)
  // signed in: the loading screen from here until the account's data is in (no flash of this screen)
  const [signedIn, setSignedIn] = useState(false)
  useEffect(() => void cloud().catch(() => {}), []) // needed right after signing in: loads meanwhile
  if (signedIn) return <Splash />
  return (
    <div className="shell">
      <div className="login2">
        {/* on top, the icon's world: its dial, and the car driving by on the road below it */}
        <div className="login2-stage">
          <Scene stage />
          <header className="login-top">
            <Brand />
          </header>
        </div>
        {/* below, a white sheet with the sign-in */}
        <div className="login2-sheet">
          <h1>
            <span>כל הרכב.</span>
            <span className="accent">במקום אחד.</span>
          </h1>
          <p className="login2-sub">טסט, ביטוח, טיפולים וק״מ, עם תזכורת בזמן.</p>
          <ul className="login2-feats">
            {(
              [
                ['reminder', 'תזכורות בזמן'],
                ['gauge', 'טיפולים לפי ק״מ'],
                ['docs', 'כל המסמכים'],
              ] as [IconName, string][]
            ).map(([icon, text]) => (
              <li key={icon}>
                <Icon name={icon} />
                {text}
              </li>
            ))}
          </ul>
          <div className="login2-actions">
            <button
              className="login2-google"
              onClick={() =>
                signInWithGoogle()
                  .then(ok => ok && setSignedIn(true))
                  .catch(e => setErr(userMessage(e)))
              }
            >
              <span className="mark">
                <GoogleMark />
              </span>
              התחברות עם Google
            </button>
            <button className="login2-guest" onClick={onGuest}>
              כניסה כאורח
            </button>
          </div>
          {err && <div className="banner">{err}</div>}
        </div>
      </div>
    </div>
  )
}
