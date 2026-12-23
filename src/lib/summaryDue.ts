import { monthSummary, prevMonth } from '../domain/summary'
import type { Data } from '../types'

export const thisMonth = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}
const SEEN_KEY = 'car-records:summary-seen'

/** Once a month (the first time the app opens in a new month): the month that ended, if anything happened in it. */
export function summaryDue(data: Data): string | null {
  const month = prevMonth(thisMonth())
  try {
    if (localStorage.getItem(SEEN_KEY) === month) return null
  } catch {
    return null // storage blocked: never nag
  }
  return data.cars.some(c => !monthSummary(data, c.id, month).empty) ? month : null
}
export function markSummarySeen(month: string) {
  try {
    localStorage.setItem(SEEN_KEY, month)
  } catch {
    // storage blocked
  }
}
