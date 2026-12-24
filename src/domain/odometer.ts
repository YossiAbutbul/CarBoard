import type { Car, Reading } from '../types'
import { diffDays, todayIso } from '../lib/dates'

/** A car's km: the last reading entered, as it is. Nothing is guessed between readings. */
export interface CarKm {
  value: number
  checkedDaysAgo: number | null
  last: Reading | null
}

export const sortReadings = (rs: Reading[]) =>
  [...rs].sort((a, b) => (a.date === b.date ? a.km - b.km : a.date < b.date ? -1 : 1))

export function carKm(rs: Reading[], today = todayIso()): CarKm {
  const last = sortReadings(rs).at(-1) ?? null
  return { value: last?.km ?? 0, checkedDaysAgo: last && Math.max(0, diffDays(today, last.date)), last }
}

export const ASK_EVERY = 7 // days between requests to update the km

/**
 * The cars to ask about on entering the app: those with no reading in the last week, unless we already
 * asked in the last week. Only the last time asked is kept, so however long nobody came in, it is one
 * request, for all of them together.
 */
export function carsToAsk(cars: Car[], readings: Reading[], asked: string | null, today = todayIso()): Car[] {
  // (abs: a date in the future, from a phone whose clock was wrong, must not silence it for long)
  if (asked && Math.abs(diffDays(today, asked)) < ASK_EVERY) return []
  return cars.filter(c => {
    const ago = carKm(readings.filter(r => r.car_id === c.id), today).checkedDaysAgo
    return ago == null || ago >= ASK_EVERY
  })
}

export function readingError(rs: Reading[], km: number): string | null {
  if (!Number.isFinite(km) || km < 0) return 'מספר ק״מ לא תקין'
  if (km > 2_000_000) return 'מספר ק״מ גבוה מדי'
  const last = sortReadings(rs).at(-1)
  if (last && km < last.km) return `הק״מ נמוך מהקריאה הקודמת (${last.km.toLocaleString('he-IL')})`
  return null
}
