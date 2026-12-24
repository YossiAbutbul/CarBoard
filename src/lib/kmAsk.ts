import { carsToAsk } from '../domain/odometer'
import type { Car, Data } from '../types'
import { todayIso } from './dates'

const KEY = 'car-records:km-asked' // the day the app last asked to update the km, on this device

/** On entering the app: the cars whose km is worth asking about now (none, most of the time). */
export function kmAskDue(data: Data, mine: (carId: string) => boolean): Car[] {
  try {
    return carsToAsk(data.cars.filter(c => mine(c.id)), data.readings, localStorage.getItem(KEY))
  } catch {
    return [] // storage blocked: never nag
  }
}
export function markKmAsked() {
  try {
    localStorage.setItem(KEY, todayIso())
  } catch {
    // storage blocked
  }
}
