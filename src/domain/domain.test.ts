import { describe, expect, it } from 'vitest'
import type { Data, Item, Reading, Table } from '../types'
import { carKm, carsToAsk, readingError } from './odometer'
import { dueInfo } from './due'
import { buildReminders } from './reminders'
import { kmStepFor, notesFor, stepFor, targetKey } from './notify'
import { buildIcs } from '../lib/ics'
import { makeActions } from '../data/actions'
import { emptyData, type Store } from '../data/store'
import { createVault, sealCode, type VaultRecord } from '../lib/vault'
import { addDays, todayIso } from '../lib/dates'
import { defaultItems, STARTER } from './defaults'

// a car starts with test, insurance and service only; these tests also need the others
const addRest = async (actions: ReturnType<typeof makeActions>, carId: string, km: number) => {
  for (const it of defaultItems(carId, km, null)) if (!STARTER.includes(it.kind)) await actions.saveItem(it)
}

const reading = (km: number, date: string, id = `${km}-${date}`): Reading => ({ id, car_id: 'c1', km, date, source: 'manual' })
const item = (p: Partial<Item>): Item => ({ id: 'i1', car_id: 'c1', kind: 'service', label: 'טיפול', every_km: null, every_months: null, due_km: null, due_date: null, ...p })

describe('km', () => {
  it('is 0 with no readings', () => {
    expect(carKm([], '2026-10-08')).toEqual({ value: 0, checkedDaysAgo: null, last: null })
  })
  it('stays the last reading, however long ago it was', () => {
    const rs = [reading(11000, '2026-09-21'), reading(10000, '2026-09-01')]
    expect(carKm(rs, '2026-09-21')).toMatchObject({ value: 11000, checkedDaysAgo: 0 })
    expect(carKm(rs, '2026-12-21')).toMatchObject({ value: 11000, checkedDaysAgo: 91 })
  })
})

describe('the weekly request to update the km', () => {
  const c = (id: string) => ({ ...car, id })
  const at = (car_id: string, date: string): Reading => ({ ...reading(10000, date, `${car_id}-${date}`), car_id })
  // enters the app on each of the days, never answering: how many cars it asks about each time
  const enter = (days: string[], cars = [c('c1')], readings = [at('c1', '2026-10-01')]) => {
    let asked: string | null = null
    return days.map(day => {
      const n = carsToAsk(cars, readings, asked, day).length
      if (n) asked = day
      return n
    })
  }

  it('waits a week after a reading, so a new car is not asked about', () => {
    expect(enter(['2026-10-01', '2026-10-07', '2026-10-08'])).toEqual([0, 0, 1])
  })
  it('asks once a week, whether it was answered or not', () => {
    expect(enter(['2026-10-08', '2026-10-08', '2026-10-09', '2026-10-14', '2026-10-15', '2026-10-16'])).toEqual([1, 0, 0, 0, 1, 0])
  })
  it('asks once after a month away, not once for each week missed', () => {
    expect(enter(['2026-10-08', '2026-11-08', '2026-11-08', '2026-11-09', '2026-11-10'])).toEqual([1, 1, 0, 0, 0])
  })
  it('asks about all the cars that need it at once, and not about one updated this week', () => {
    const readings = [at('c1', '2026-10-01'), at('c2', '2026-09-01'), at('c3', '2026-09-01'), at('c3', '2026-10-06')]
    expect(carsToAsk([c('c1'), c('c2'), c('c3')], readings, null, '2026-10-08').map(x => x.id)).toEqual(['c1', 'c2'])
  })
  it('a wrong clock (asked "in the future") does not silence it', () => {
    expect(carsToAsk([c('c1')], [at('c1', '2026-10-01')], '2030-01-01', '2026-10-08')).toHaveLength(1)
  })
})

describe('reading checks', () => {
  const rs = [reading(50000, '2026-09-01')]
  it('refuses a value below the last reading', () => expect(readingError(rs, 49999)).toMatch(/נמוך/))
  it('refuses negative and absurd values', () => {
    expect(readingError(rs, -1)).toBeTruthy()
    expect(readingError(rs, 3_000_000)).toBeTruthy()
  })
  it('accepts an equal or higher value', () => {
    expect(readingError(rs, 50000)).toBeNull()
    expect(readingError(rs, 50001)).toBeNull()
  })
})

describe('due status', () => {
  const km = { value: 100000, checkedDaysAgo: 0, last: null }
  const today = '2026-10-08'
  it('is unset without a km or date target', () => expect(dueInfo(item({}), km, today).status).toBe('unset'))
  it('is ok far from the target', () => expect(dueInfo(item({ due_km: 110000, every_km: 15000 }), km, today).status).toBe('ok'))
  it('is soon within 1,000 km', () => expect(dueInfo(item({ due_km: 100900 }), km, today).status).toBe('soon'))
  it('is due within 200 km', () => expect(dueInfo(item({ due_km: 100150 }), km, today).status).toBe('due'))
  it('is overdue past the km target', () => expect(dueInfo(item({ due_km: 99000 }), km, today).status).toBe('overdue'))
  it('is soon within 30 days by date', () => expect(dueInfo(item({ due_date: addDays(today, 20) }), km, today).status).toBe('soon'))
  it('is overdue past the date', () => expect(dueInfo(item({ due_date: addDays(today, -1) }), km, today).status).toBe('overdue'))
  it('is booked (בטיפול) with an appointment, until its day passes', () => {
    const late = { due_km: 99000 }
    expect(dueInfo(item({ ...late, booked: { date: addDays(today, 3), time: '09:00' } }), km, today).status).toBe('booked')
    expect(dueInfo(item({ ...late, booked: { date: today, time: '09:00' } }), km, today).status).toBe('booked')
    expect(dueInfo(item({ ...late, booked: { date: addDays(today, -1), time: '09:00' } }), km, today).status).toBe('overdue')
    // an appointment does not hide that a thing is fine (once serviced, it is ok)
    expect(dueInfo(item({ due_km: 110000, booked: { date: today, time: '09:00' } }), km, today).status).toBe('ok')
  })
  it('takes whichever limit comes first', () => {
    // km: 5,000 left is fine; date: 10 days is soon → the date counts
    const d = dueInfo(item({ due_km: 105000, due_date: addDays(today, 10) }), km, today)
    expect(d).toMatchObject({ by: 'date', status: 'soon', days: 10 })
    // the other way round: 100 km left, and months to the date
    expect(dueInfo(item({ due_km: 100100, due_date: addDays(today, 200) }), km, today)).toMatchObject({ by: 'km', status: 'due', days: null, kmLeft: 100 })
  })
  it('with both limits equally far, the one with more of its interval used', () => {
    const both = { every_km: 15000, every_months: 12 }
    expect(dueInfo(item({ ...both, due_km: 105000, due_date: addDays(today, 300) }), km, today).by).toBe('km')
    expect(dueInfo(item({ ...both, due_km: 114000, due_date: addDays(today, 100) }), km, today).by).toBe('date')
  })
  it('a km limit gets no made-up date, and does not move until a reading is entered', () => {
    const it1 = item({ due_km: 100300 })
    expect(dueInfo(it1, km, today)).toMatchObject({ status: 'soon', kmLeft: 300, dueOn: null })
    expect(dueInfo(it1, km, addDays(today, 90))).toEqual(dueInfo(it1, km, today))
  })
})

describe('reminders', () => {
  it('sorts the most urgent first', () => {
    const km = carKm([reading(100000, todayIso())])
    const rs = buildReminders(
      [item({ id: 'a', due_km: 120000 }), item({ id: 'b', due_km: 99000 }), item({ id: 'c', due_date: addDays(todayIso(), 20) }), item({ id: 'd' })],
      km,
    )
    expect(rs.map(r => r.item.id)).toEqual(['b', 'c', 'a', 'd'])
    // overdue: the status says so; the headline is how far past
    expect(rs[0].status).toBe('overdue')
    expect(rs[0].headline).toBe('לפני 1,000 ק״מ')
    const late = buildReminders([item({ id: 'e', due_date: addDays(todayIso(), -4) })], km)
    expect(late[0].headline).toBe('לפני 4 ימים')
  })
  it('go to the calendar only when they have a date', () => {
    const rs = buildReminders([item({ id: 'km', due_km: 120000 }), item({ id: 'both', due_km: 100100, due_date: '2027-03-01' })], carKm([reading(100000, todayIso())]))
    const ics = buildIcs({ ...car, id: 'c1' }, rs)
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1)
    expect(ics).toMatch(/UID:both@.*\r\n.*\r\nDTSTART;VALUE=DATE:20270301/)
  })
})

/* ─── actions against an in-memory store ─── */

const removed: string[] = []
function memoryStore(): Store & { data: Data } {
  const data = emptyData()
  const rows = (t: Table) => data[t] as unknown as { id: string }[]
  let vault: VaultRecord | null = null
  return {
    mode: 'local',
    data,
    vault: { load: async () => vault, change: async f => (vault = f(vault)) },
    loadAll: async () => structuredClone(data),
    insert: async (t, row) => void rows(t).push(structuredClone(row) as never),
    update: async (t, id, patch) => {
      const r = rows(t).find(x => x.id === id)
      if (r) Object.assign(r, patch)
    },
    remove: async (t, id) => {
      const list = rows(t)
      list.splice(list.findIndex(x => x.id === id), 1)
    },
    upload: async name => `mem:${name}`,
    fileUrl: async ref => ref,
    removeFile: async ref => void removed.push(ref),
  }
}

function setup() {
  const store = memoryStore()
  let snapshot = structuredClone(store.data)
  const actions = makeActions(store, () => snapshot, async () => void (snapshot = structuredClone(store.data)))
  return { store, actions, data: () => snapshot }
}

const car = { name: 'קיה', plate: '12-345-67', make: 'קיה', model: 'PICANTO', year: 2018, color: 'לבן', fuel: null, tyres: null, image_url: null }

describe('actions', () => {
  it('adds a car with a start reading and the default reminders', async () => {
    const { actions, data } = setup()
    const id = await actions.addCar(car, 50000, '2027-01-01')
    expect(data().cars).toHaveLength(1)
    expect(data().readings[0]).toMatchObject({ car_id: id, km: 50000, source: 'start' })
    const kinds = data().items.map(i => i.kind).sort()
    expect(kinds).toEqual(['insurance', 'service', 'test'])
    expect(data().items.find(i => i.kind === 'test')?.due_date).toBe('2027-01-01')
    expect(data().items.find(i => i.kind === 'service')?.due_km).toBe(65000)
  })

  it('a periodic service moves the service and oil reminders and records the km', async () => {
    const { actions, data } = setup()
    const id = await actions.addCar(car, 50000, null)
    await addRest(actions, id, 50000)
    await actions.saveService({ car_id: id, type: 'service', title: 'טיפול', date: todayIso(), km: 52000, price: 900, garage: null, notes: null, receipt: null })
    expect(data().items.find(i => i.kind === 'service')?.due_km).toBe(67000)
    expect(data().items.find(i => i.kind === 'oil')?.due_km).toBe(62000)
    expect(data().items.find(i => i.kind === 'tyres')?.due_km).toBe(100000) // untouched
    expect(data().readings.map(r => r.km)).toContain(52000)
  })

  it('refuses a lower reading, fixes a mistyped one, and keeps the last one', async () => {
    const { actions, data } = setup()
    const id = await actions.addCar(car, 50000, null)
    await actions.addReading(id, 95000, 'manual') // typo: meant 59,000
    await expect(actions.addReading(id, 59000, 'manual')).rejects.toThrow()
    const typo = data().readings.find(r => r.km === 95000)!
    await actions.updateReading(typo.id, 59000)
    expect(data().readings.find(r => r.id === typo.id)?.km).toBe(59000)
    await expect(actions.updateReading(typo.id, 40000)).rejects.toThrow() // below the start reading
    await actions.deleteReading(typo.id)
    await expect(actions.deleteReading(data().readings[0].id)).rejects.toThrow() // the only one left
  })

  it('an insurance document sets the insurance reminder date', async () => {
    const { actions, data } = setup()
    const id = await actions.addCar(car, 50000, null)
    await actions.saveDocument({ id: 'd1', car_id: id, kind: 'insurance', title: 'ביטוח', provider: 'הראל', number: null, expiry: '2027-03-01', files: [] })
    expect(data().items.find(i => i.kind === 'insurance')?.due_date).toBe('2027-03-01')
  })

  it('deleting a car deletes everything that belongs to it', async () => {
    const { actions, data } = setup()
    const a = await actions.addCar(car, 50000, null)
    const b = await actions.addCar({ ...car, name: 'שני' }, 1000, null)
    await actions.saveService({ car_id: a, type: 'oil', title: 'שמן', date: todayIso(), km: 50500, price: null, garage: null, notes: null, receipt: null })
    await actions.deleteCar(a)
    const d = data()
    expect(d.cars.map(c => c.id)).toEqual([b])
    for (const t of ['readings', 'items', 'services', 'documents'] as const) expect(d[t].every(r => r.car_id === b)).toBe(true)
  })
})

describe('fixes from the walk-through', () => {
  it('adds calendar days across the daylight saving change', () => {
    expect(addDays('2026-10-25', 1)).toBe('2026-10-26')
    expect(addDays('2026-03-27', 1)).toBe('2026-03-28')
    expect(addDays('2026-10-26', -1)).toBe('2026-10-25')
  })

  it('a service on a km already recorded today adds no duplicate reading', async () => {
    const { actions, data } = setup()
    const id = await actions.addCar(car, 50000, null)
    await actions.addReading(id, 51000, 'manual')
    await actions.saveService({ car_id: id, type: 'oil', title: 'שמן', date: todayIso(), km: 51000, price: null, garage: null, notes: null, receipt: null })
    expect(data().readings.filter(r => r.km === 51000)).toHaveLength(1)
  })

  it('fixing the km of the latest service moves the due point again', async () => {
    const { actions, data } = setup()
    const id = await actions.addCar(car, 50000, null)
    await addRest(actions, id, 50000)
    await actions.saveService({ car_id: id, type: 'service', title: 'טיפול', date: todayIso(), km: 59000, price: null, garage: null, notes: null, receipt: null })
    const s = data().services[0]
    await actions.updateService(s.id, { km: 52000 })
    expect(data().items.find(i => i.kind === 'service')?.due_km).toBe(67000)
    expect(data().items.find(i => i.kind === 'oil')?.due_km).toBe(62000)
  })

  it('reset deletes every car and all their records', async () => {
    const { actions, data } = setup()
    const a = await actions.addCar(car, 50000, null)
    await actions.addCar({ ...car, name: 'שני' }, 1000, null)
    await actions.saveService({ car_id: a, type: 'oil', title: 'שמן', date: todayIso(), km: 50500, price: null, garage: null, notes: null, receipt: null })
    await actions.resetAll()
    expect(data()).toEqual(emptyData())
  })

  it('deleting a file takes it off its document and its service', async () => {
    const { actions, data } = setup()
    const id = await actions.addCar(car, 50000, null)
    await actions.saveDocument({ id: 'd1', car_id: id, kind: 'insurance', title: 'ביטוח', provider: null, number: null, expiry: null, files: ['mem:a', 'mem:b'] })
    await actions.saveService({ car_id: id, type: 'oil', title: 'שמן', date: todayIso(), km: 50500, price: null, garage: null, notes: null, receipt: 'mem:b' })
    await actions.deleteFile('mem:b')
    expect(data().documents[0].files).toEqual(['mem:a'])
    expect(data().services[0].receipt).toBeNull()
  })

  it('files nothing points to any more are deleted', async () => {
    const { actions } = setup()
    removed.length = 0
    const id = await actions.addCar(car, 50000, null)
    await actions.saveDocument({ id: 'd1', car_id: id, kind: 'insurance', title: 'ביטוח', provider: null, number: null, expiry: null, files: ['mem:p1', 'mem:p2'] })
    await actions.saveDocument({ id: 'd1', car_id: id, kind: 'insurance', title: 'ביטוח', provider: null, number: null, expiry: null, files: ['mem:p1'] })
    expect(removed).toEqual(['mem:p2']) // taken off the document and saved
    await actions.saveService({ car_id: id, type: 'oil', title: 'שמן', date: todayIso(), km: 50500, price: null, garage: null, notes: null, receipt: 'mem:r1' })
    await actions.deleteCar(id)
    expect(removed.sort()).toEqual(['mem:p1', 'mem:p2', 'mem:r1'])
  })

  it("a car's code goes with the car, and the whole vault with a reset", async () => {
    const { actions, store } = setup()
    const a = await actions.addCar(car, 1000, null)
    const b = await actions.addCar(car, 2000, null)
    const v = await createVault('סוד-ארוך-123')
    await store.vault.change(() => v.record)
    for (const id of [a, b]) await store.vault.change(await sealCode(v, id, '4821'))
    await actions.deleteCar(a)
    expect(Object.keys((await store.vault.load())!.codes)).toEqual([b])
    await actions.resetAll()
    expect(await store.vault.load()).toBeNull()
  })

})

describe('push notifications', () => {
  const today = '2026-10-08'
  const car1 = { ...car, id: 'c1' }
  const rd = [reading(100000, today)]
  const mk = (p: Partial<Item>) => item({ car_id: 'c1', ...p })
  it('7 days before a date', () => {
    const n = notesFor(car1, [mk({ id: 'i1', label: 'ביטוח', due_date: addDays(today, 7) })], rd, {}, today)
    expect(n).toHaveLength(1)
    expect(n[0].step).toBe('d7')
    expect(n[0].title).toBe('ביטוח · קיה')
  })
  it('nothing far away, nothing without a target', () => {
    expect(notesFor(car1, [mk({ due_date: addDays(today, 40) }), mk({ id: 'i2' })], rd, {}, today)).toEqual([])
  })
  it('each step once, and not an earlier one after a later one', () => {
    const r = mk({ id: 'i1', due_date: addDays(today, 1) })
    expect(notesFor(car1, [r], rd, { [targetKey(r)]: ['d1'] }, today)).toEqual([])
    expect(notesFor(car1, [mk({ id: 'i1', due_date: addDays(today, 7) })], rd, { [targetKey(mk({ id: 'i1', due_date: addDays(today, 7) }))]: ['d1'] }, today)).toEqual([])
  })
  it('a new target starts over', () => {
    const old = mk({ id: 'i1', due_date: addDays(today, 3) })
    const moved = mk({ id: 'i1', due_date: addDays(today, 7) })
    expect(notesFor(car1, [moved], rd, { [targetKey(old)]: ['d7', 'd1'] }, today)[0].step).toBe('d7')
  })
  it('by km: how many km are left', () => {
    const n = notesFor(car1, [mk({ id: 'i1', label: 'שמן', due_km: 100200 })], rd, {}, today)
    expect(n[0].body).toBe('נשארו 200 ק״מ')
  })
  it('by km: 1,000 km before for "a month / two weeks before", 200 for "a week" or less, and once past it', () => {
    const at = (days: number[], late = true) => [1500, 1000, 500, 200, 0, -1].map(left => kmStepFor(left, { days, late }))
    expect(at([30, 7])).toEqual([null, 'km1000', 'km1000', 'km200', 'km200', 'late'])
    expect(at([7, 1, 0])).toEqual([null, null, null, 'km200', 'km200', 'late'])
    expect(at([14], false)).toEqual([null, 'km1000', 'km1000', 'km1000', 'km1000', null])
    expect(at([])).toEqual([null, null, null, null, null, 'late'])
  })
  it('by km: each step once, with no new reading nothing more is sent', () => {
    const r = mk({ id: 'i1', due_km: 100150 })
    const prefs = { days: [30, 7], late: true }
    expect(notesFor(car1, [r], rd, { [targetKey(r)]: ['km1000'] }, today, prefs)[0].step).toBe('km200')
    expect(notesFor(car1, [r], rd, { [targetKey(r)]: ['km200'] }, addDays(today, 30), prefs)).toEqual([])
    // the date's steps and the km's do not count for each other
    expect(notesFor(car1, [r], rd, { [targetKey(r)]: ['d7'] }, today, prefs)[0].step).toBe('km200')
  })
  it('overdue once', () => {
    const r = mk({ id: 'i1', due_date: addDays(today, -3) })
    expect(notesFor(car1, [r], rd, {}, today)[0].step).toBe('late')
    expect(notesFor(car1, [r], rd, { [targetKey(r)]: ['late'] }, today)).toEqual([])
  })
  it('sends a chosen day on the day, or up to two days late, never weeks late', () => {
    const p = { days: [30, 7, 1, 0], late: true }
    expect([31, 30, 29, 28, 27, 22, 8, 7, 5, 4, 2, 1, 0].map(d => stepFor(d, p))).toEqual([null, 'd30', 'd30', 'd30', null, null, null, 'd7', 'd7', null, null, 'd1', 'd0'])
  })

  it('follows the chosen days', () => {
    const r = mk({ id: 'i1', due_date: addDays(today, 25) })
    expect(notesFor(car1, [r], rd, {}, today, { days: [7, 0], late: false })).toEqual([])
    // 25 days left is not "a month before" any more: that day has passed (no catching up days later)
    expect(notesFor(car1, [r], rd, {}, today, { days: [30, 7], late: false })).toEqual([])
    const near = mk({ id: 'i3', due_date: addDays(today, 29) })
    expect(notesFor(car1, [near], rd, {}, today, { days: [30, 7], late: false })[0].step).toBe('d30') // a day late is fine
    const late = mk({ id: 'i2', due_date: addDays(today, -2) })
    expect(notesFor(car1, [late], rd, {}, today, { days: [7], late: false })).toEqual([])
  })
})
