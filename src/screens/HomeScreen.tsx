import { Icon, kindIcon } from '../components/Icon'
import { Glance, GlanceCell, PageHero, TopBar, useCountUp } from '../components/Chrome'
import { useApp } from '../data/AppData'
import { STATUS_TEXT } from '../domain/labels'
import type { Reminder } from '../domain/reminders'
import { agoText, fmtDate, fmtKm, fmtNum, greeting, longDate } from '../lib/i18n'
import type { OpenSheet } from '../App'

const FIRST = ['test', 'insurance', 'service']
// fixed places for the main reminders; Array.sort is stable, so the rest keep their urgency order
const rank = (r: Reminder) => (FIRST.includes(r.item.kind) ? FIRST.indexOf(r.item.kind) : FIRST.length)

export function HomeScreen({
  open,
  openCars,
  openSettings,
  userName,
}: {
  open: OpenSheet
  openCars(): void
  openSettings(): void
  userName: string | null
}) {
  const { car, km, reminders, store } = useApp()
  const kmShown = useCountUp(km.value)

  if (!car) return null // no car: App shows the first-run car step instead

  const urgent = reminders.filter(r => r.status === 'due' || r.status === 'overdue')
  const soon = reminders.filter(r => r.status === 'soon')
  const booked = reminders.filter(r => r.status === 'booked')
  const insurance = reminders.find(r => r.item.kind === 'insurance')
  const test = reminders.find(r => r.item.kind === 'test')
  const state = urgent.length ? (urgent.some(r => r.status === 'overdue') ? 'overdue' : 'due') : booked.length ? 'booked' : soon.length ? 'soon' : 'ok'
  const stateText = urgent.length
    ? urgent.length === 1
      ? `${urgent[0].item.label} · ${STATUS_TEXT[urgent[0].status]}`
      : `${urgent.length} דברים לטפל בהם`
    : booked.length
      ? booked.length === 1
        ? `${booked[0].item.label} · בטיפול, ${booked[0].detail.replace('נקבע ל־', '')}`
        : `${booked.length} דברים בטיפול`
      : soon.length
      ? `הכל תקין · בקרוב ${soon[0].item.label}, ${soon[0].headline}`
      : 'הכל תקין'

  return (
    <div className="reveal home">
      <PageHero dial>
        <TopBar openCars={openCars} openSettings={openSettings} />
        <div className="greet">
          <div className="date">{longDate()}</div>
          <h1>{userName ? `שלום, ${userName}` : greeting()}</h1>
          {/* when something needs action, the pill opens "when will you take care of it?" (into the calendar) */}
          {urgent.length ? (
            <button className="state-pill go" data-s={state} onClick={() => open({ t: 'schedule' })}>
              {stateText}
              <Icon name="forward" />
            </button>
          ) : (
            <div className="state-pill" data-s={state}>
              {stateText}
            </div>
          )}
        </div>
        <Glance>
          <GlanceCell
            k="ק״מ"
            v={fmtNum(kmShown)}
            d={`עודכן ${agoText(km.checkedDaysAgo ?? 0)}`}
            onClick={() => open({ t: 'odo' })}
            tour="km"
          />
          {insurance && <ReminderCell r={insurance} title="ביטוח" open={open} tour="insurance" />}
          {test && <ReminderCell r={test} title="טסט" open={open} tour="test" />}
        </Glance>
      </PageHero>

      {/* on a PC: the actions, and beside the cards what is coming up */}
      <div className="home-duo">
      <div className="actions" data-tour="actions">
        {/* the small line under each label shows on a PC only, where the buttons are larger */}
        <button onClick={() => open({ t: 'odo' })}>
          <span className="a-ic">
            <Icon name="gauge" />
          </span>
          <span className="a-l">
            עדכון ק״מ<small>קודם: {fmtNum(km.value)}</small>
          </span>
        </button>
        <button onClick={() => open({ t: 'item' })}>
          <span className="a-ic">
            <Icon name="reminder" />
          </span>
          <span className="a-l">
            תזכורת<small>טסט, שמן, צמיגים…</small>
          </span>
        </button>
        <button onClick={() => open({ t: 'service' })}>
          <span className="a-ic">
            <Icon name="service" />
          </span>
          <span className="a-l">
            טיפול<small>רישום עם קבלה</small>
          </span>
        </button>
        <button onClick={() => open({ t: 'doc' })}>
          <span className="a-ic">
            <Icon name="docs" />
          </span>
          <span className="a-l">
            מסמך<small>צילום או קובץ</small>
          </span>
        </button>
      </div>

      {/* PC only: what is coming up, the most urgent first (the phone has no room for it beside the cards) */}
      <Upcoming reminders={reminders} open={open} />
      </div>

      <div className="sec">
        <h2>מצב הרכב</h2>
        <button className="add-btn" onClick={() => open({ t: 'item' })}>
          תזכורת חדשה <Icon name="plus" />
        </button>
      </div>
      <div className="tiles" style={{ marginTop: 0 }} data-tour="tiles">
        {/* test, insurance and periodic service in fixed places first (right to left, row by row), the rest by urgency */}
        {[...reminders].sort((a, b) => rank(a) - rank(b)).map(r => (
          <Tile key={r.item.id} r={r} open={open} />
        ))}
      </div>

      {/* the car's code: whoever added the car sets it, and their family opens it too */}
      {(store.owns?.('cars', car.id) !== false || (store.share && car.owner)) && (
        <button className="code-row" onClick={() => open({ t: 'code', car })}>
          <span className="ic">
            <Icon name="lock" />
          </span>
          <span className="code-row-l">
            <b>קוד הרכב</b>
            <small>מוצפן, ונפתח עם הסיסמה שלך</small>
          </span>
          <Icon name="forward" />
        </button>
      )}
    </div>
  )
}

/** The limit itself: its date, or its km. */
const dueAt = (r: Reminder) => (r.by === 'km' ? fmtKm(r.item.due_km!) : fmtDate(r.dueOn!))

function Upcoming({ reminders, open }: { reminders: Reminder[]; open: OpenSheet }) {
  const next = reminders.filter(r => r.status !== 'unset').slice(0, 5) // they come sorted
  if (!next.length) return null
  return (
    <div className="upcoming">
      <h3>בקרוב</h3>
      {next.map(r => (
        <button key={r.item.id} data-s={r.status} onClick={() => open({ t: 'item', item: r.item })}>
          <span className="u-ic">
            <Icon name={kindIcon(r.item.kind)} />
          </span>
          <span className="u-l">
            <b>{r.item.label}</b>
            <small>{dueAt(r)}</small>
          </span>
          <span className="u-v">{r.status === 'overdue' ? STATUS_TEXT.overdue : r.headline}</span>
        </button>
      ))}
    </div>
  )
}

function ReminderCell({ r, title, open, tour }: { r: Reminder; title: string; open: OpenSheet; tour?: string }) {
  return (
    <GlanceCell
      k={title}
      // the unit moves to the line below so the number fits the narrow cell
      v={r.status === 'unset' ? 'אין' : r.headline.replace(' ק״מ', '')}
      d={r.headline.endsWith('ק״מ') ? `ק״מ · ${STATUS_TEXT[r.status]}` : STATUS_TEXT[r.status]}
      s={r.status}
      onClick={() => open({ t: 'item', item: r.item })}
      tour={tour}
    />
  )
}

function Tile({ r, open }: { r: Reminder; open: OpenSheet }) {
  const { data } = useApp()
  const insurer =
    r.item.kind === 'insurance' ? data.documents.find(d => d.car_id === r.item.car_id && d.kind === 'insurance')?.provider : null
  return (
    <button className="tile" data-s={r.status} onClick={() => open({ t: 'item', item: r.item })}>
      <div className="l" style={{ display: 'flex', justifyContent: 'space-between' }}>
        {r.item.label}
        <Icon name={kindIcon(r.item.kind)} />
      </div>
      {insurer && <span className="s">{insurer}</span>}
      {r.status === 'unset' ? (
        // not set yet: the same three lines as the others, the bar empty and an invitation under it
        <>
          <div className="v" style={{ fontSize: 20 }}>{r.headline}</div>
          <div className="tbar unset-bar" aria-hidden="true" />
          <div className="tfoot">
            <span className="set-cta">
              הגדרת מועד <Icon name="plus" />
            </span>
          </div>
        </>
      ) : (
        <>
          {/* the time bar: empties as the date (or the km) comes closer */}
          <div className="v" style={{ fontSize: 20 }}>{r.headline}</div>
          <div className="tbar" aria-hidden="true">
            <i style={{ width: `${r.status === 'overdue' || r.status === 'booked' ? 100 : Math.max(4, (1 - r.progress) * 100)}%` }} />
          </div>
          <div className="tfoot">
            <span className="state">{STATUS_TEXT[r.status]}</span>
            {/* in hand: the appointment's day instead of the due date */}
            {r.status === 'booked' && r.item.booked ? (
              <span className="when">
                {fmtDate(r.item.booked.date)} · {r.item.booked.time}
              </span>
            ) : (
              <span className="when">{dueAt(r)}</span>
            )}
          </div>
        </>
      )}
    </button>
  )
}
