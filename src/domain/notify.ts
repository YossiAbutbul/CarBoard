import type { Car, Item, Reading } from '../types'
import { dueInfo } from './due'
import { carKm } from './odometer'
import { fmtDate, fmtDays, fmtNum } from '../lib/i18n'
import { todayIso } from '../lib/dates'

/*
 * Which push notifications to send today. The user picks when: some of 30, 14, 7 and 1 days before,
 * on the day (0), and once when overdue. Each step once. The steps already sent are kept per
 * reminder *target* (its due km and date), so after a service moves the target they start over.
 * A km limit has no days to count: it goes by the km left at the last reading (kmStepFor).
 */

export type Step = string // 'd30' | 'd14' | 'd7' | 'd1' | 'd0' | 'km1000' | 'km200' | 'late'
export type Sent = Record<string, Step[]> // target key → steps sent

export interface NotifyPrefs {
  days: number[] // days before: some of 30, 14, 7, 1, 0 (0 = on the day)
  late: boolean // once when overdue
  family?: boolean // also the other family members' cars
}
export const NOTIFY_DAYS = [30, 14, 7, 1, 0]
export const DEFAULT_PREFS: NotifyPrefs = { days: [7, 1, 0], late: true }

export interface Note {
  key: string
  step: Step
  title: string
  body: string
  tag: string // one notification per reminder on the phone: a newer one replaces the older
}

export const targetKey = (it: Item) => `${it.id}:${it.due_km ?? ''}:${it.due_date ?? ''}`

// how far ahead a step is, in days or in km: later steps have smaller numbers ('late' is the last)
const ahead = (s: Step) => (s === 'late' ? -1 : Number(s.replace(/^\D+/, '')))
const isKm = (s: Step) => s.startsWith('km')

// a chosen point is still sent this many days after it, in case a daily run was missed
const GRACE = 2

/**
 * The step for `days` left: a chosen point on its day, or up to GRACE days after it (7 chosen: sent
 * with 7, 6 or 5 days left). Further past it, the point is skipped and the next chosen one waits for
 * its own day: a reminder made 22 days ahead with "a month before" chosen does not say "in 22 days".
 */
export function stepFor(days: number, prefs: NotifyPrefs): Step | null {
  if (days < 0) return prefs.late ? 'late' : null
  const t = [...prefs.days].sort((a, b) => a - b).find(d => days <= d && days >= d - GRACE)
  return t == null ? null : `d${t}`
}

/**
 * The step for `left` km: 1,000 km before for whoever chose a month or two weeks before, 200 km before
 * for whoever chose a week or less, and once when past it.
 */
export function kmStepFor(left: number, prefs: NotifyPrefs): Step | null {
  if (left < 0) return prefs.late ? 'late' : null
  if (left <= 200 && prefs.days.some(d => d < 14)) return 'km200'
  if (left <= 1000 && prefs.days.some(d => d >= 14)) return 'km1000'
  return null
}

export function notesFor(car: Car, items: Item[], readings: Reading[], sent: Sent, today = todayIso(), prefs: NotifyPrefs = DEFAULT_PREFS): Note[] {
  const km = carKm(readings.filter(r => r.car_id === car.id), today)
  const notes: Note[] = []
  for (const it of items.filter(i => i.car_id === car.id)) {
    const d = dueInfo(it, km, today)
    const step = d.by === 'km' ? kmStepFor(d.kmLeft!, prefs) : d.by === 'date' ? stepFor(d.days!, prefs) : null
    if (!step) continue
    const key = targetKey(it)
    const done = sent[key] ?? []
    // already sent this step, or a later one (a day was missed): nothing new to say
    if (done.some(s => (s === 'late' || isKm(s) === isKm(step)) && ahead(s) <= ahead(step))) continue
    const when =
      step === 'late'
        ? 'עבר המועד. כדאי לטפל בהקדם.'
        : d.by === 'km'
          ? `נשארו ${fmtNum(d.kmLeft!)} ק״מ`
          : step === 'd0'
            ? `היום${it.due_date ? `, ${fmtDate(it.due_date)}` : ''}`
            : `בעוד ${fmtDays(d.days!)}${it.due_date ? `, ${fmtDate(it.due_date)}` : ''}`
    notes.push({ key, step, title: `${it.label} · ${car.name}`, body: when, tag: `${car.id}:${it.id}` })
  }
  return notes
}
