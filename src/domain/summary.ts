import type { Data, Item, Reading, ServiceRecord } from '../types'
import { carKm } from './odometer'
import { dueInfo } from './due'
import { totals } from './fuel'
import { addDays } from '../lib/dates'

/*
 * A car's month in numbers, for the summary that opens at the start of each month: what it cost
 * (fuel and services), how far it went, against the month before, and what is due next.
 */

export interface MonthSummary {
  month: string // YYYY-MM
  km: number | null // driven that month (null: not enough readings to tell)
  fuel: { spent: number; liters: number; count: number; perLiter: number | null }
  services: ServiceRecord[]
  servicesSpent: number
  total: number // fuel + services
  prevTotal: number // the month before, for the comparison
  upcoming: { item: Item; days: number | null; kmLeft: number | null }[] // due soon: within 30 days, or 1,000 km (days null)
  empty: boolean // nothing logged that month
}

/** "2026-09" → the month before, "2026-08". */
export const prevMonth = (m: string) => {
  const [y, mo] = m.split('-').map(Number)
  const d = new Date(y, mo - 2, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}
const nextMonth = (m: string) => {
  const [y, mo] = m.split('-').map(Number)
  const d = new Date(y, mo, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function spentIn(data: Data, carId: string, month: string) {
  const fuel = totals(data.fuel.filter(f => f.car_id === carId && f.date.startsWith(month)))
  const services = data.services.filter(s => s.car_id === carId && s.date.startsWith(month))
  return { fuel, services, servicesSpent: services.reduce((n, s) => n + (s.price ?? 0), 0) }
}

// a reading this many days before the month's edge still stands for it (a weekly update, a few days late)
const EDGE_DAYS = 10
/** The km at a month's edge: the last reading by then, or null when it is too old to tell. */
function kmAt(readings: Reading[], date: string): number | null {
  const { value, checkedDaysAgo } = carKm(readings.filter(r => r.date <= date), date)
  return checkedDaysAgo != null && checkedDaysAgo <= EDGE_DAYS ? value : null
}

export function monthSummary(data: Data, carId: string, month: string): MonthSummary {
  const start = `${month}-01`
  const end = addDays(`${nextMonth(month)}-01`, -1) // the month's last day
  const readings = data.readings.filter(r => r.car_id === carId)
  const from = kmAt(readings, start)
  const to = kmAt(readings, end)
  const km = from != null && to != null ? Math.max(0, to - from) : null

  const now = spentIn(data, carId, month)
  const prev = spentIn(data, carId, prevMonth(month))
  const liters = data.fuel.filter(f => f.car_id === carId && f.date.startsWith(month)).reduce((n, f) => n + (f.liters ?? 0), 0)
  const kmNow = carKm(readings)
  const upcoming = data.items
    .filter(i => i.car_id === carId)
    .map(item => ({ item, ...dueInfo(item, kmNow) }))
    .filter(u => u.status !== 'unset' && u.status !== 'ok')
    .sort((a, b) => (a.days ?? 0) - (b.days ?? 0)) // by km: with today's
    .map(({ item, days, kmLeft }) => ({ item, days, kmLeft }))

  const total = now.fuel.spent + now.servicesSpent
  return {
    month,
    km,
    fuel: { spent: now.fuel.spent, liters, count: now.fuel.count, perLiter: now.fuel.perLiter },
    services: now.services.sort((a, b) => (a.date < b.date ? -1 : 1)),
    servicesSpent: now.servicesSpent,
    total,
    prevTotal: prev.fuel.spent + prev.servicesSpent,
    upcoming,
    empty: now.fuel.count === 0 && now.services.length === 0 && !km,
  }
}
