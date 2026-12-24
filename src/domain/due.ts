import type { Item } from '../types'
import type { CarKm } from './odometer'
import { diffDays, todayIso } from '../lib/dates'

export type Status = 'ok' | 'soon' | 'due' | 'overdue' | 'booked' | 'unset'

export interface DueInfo {
  status: Status
  days: number | null // days left, when the date is the limit that counts
  kmLeft: number | null // against the last reading
  by: 'km' | 'date' | null
  dueOn: string | null // the due date, if there is one (a km limit has none: nobody knows when it will be reached)
  progress: number // 0..1 of the interval used
}

const LEVELS = ['ok', 'soon', 'due', 'overdue'] as const
const levelOf = (left: number, due: number, soon: number) => (left < 0 ? 3 : left <= due ? 2 : left <= soon ? 1 : 0)
const clamp = (n: number) => Math.max(0, Math.min(1, n))

export function dueInfo(it: Item, km: CarKm, today = todayIso()): DueInfo {
  const days = it.due_date ? diffDays(it.due_date, today) : null
  const kmLeft = it.due_km != null ? it.due_km - km.value : null
  if (days == null && kmLeft == null) return { status: 'unset', days: null, kmLeft: null, by: null, dueOn: null, progress: 0 }

  const dateLevel = days == null ? -1 : levelOf(days, 7, 30)
  const kmLevel = kmLeft == null ? -1 : levelOf(kmLeft, 200, 1000)
  const dateUsed = days != null && it.every_months ? clamp(1 - days / (it.every_months * 30.4)) : null
  const kmUsed = kmLeft != null && it.every_km ? clamp(1 - kmLeft / it.every_km) : null
  // both limits: the more urgent one counts; equally urgent, the one with more of its interval used
  const by: 'km' | 'date' =
    kmLevel !== dateLevel ? (kmLevel > dateLevel ? 'km' : 'date') : kmUsed != null && dateUsed != null && kmUsed > dateUsed ? 'km' : 'date'

  let status: Status = LEVELS[Math.max(dateLevel, kmLevel)]
  // due, but an appointment is set for it: taken care of, until the day of the appointment passes
  if ((status === 'due' || status === 'overdue') && it.booked && it.booked.date >= today) status = 'booked'

  const progress = (by === 'km' ? kmUsed : dateUsed) ?? (status === 'ok' ? 0.3 : status === 'soon' ? 0.8 : 1)
  return { status, days: by === 'date' ? days : null, kmLeft, by, dueOn: it.due_date, progress }
}
