import type { Car, CarDocument, Data, Fuel, Item, Reading, ReadingSource, ServiceRecord } from '../types'
import type { Store } from './store'
import { defaultItems, STARTER } from '../domain/defaults'
import { lookupPlate, type PlateInfo } from '../lib/govil'
import { findDuplicateFuel } from '../domain/fuel'
import { readingError } from '../domain/odometer'
import { addMonths, todayIso } from '../lib/dates'
import { uid } from '../lib/uid'
import { dropCode } from '../lib/vault'

export function makeActions(store: Store, getData: () => Data, refresh: () => Promise<void>) {
  const readingsOf = (carId: string) => getData().readings.filter(r => r.car_id === carId)
  // uploaded files nothing points to any more are deleted, so they stop taking space
  const dropFiles = async (refs: (string | null | undefined)[]) => {
    for (const ref of refs) if (ref) await store.removeFile?.(ref).catch(() => {})
  }

  async function insertReading(carId: string, km: number, source: ReadingSource, date = todayIso()) {
    const err = readingError(readingsOf(carId).filter(r => r.date <= date), km)
    if (err) throw new Error(err)
    const r: Reading = { id: uid(), car_id: carId, km: Math.round(km), date, source }
    await store.insert('readings', r)
  }

  /** Keeps the engine size and horsepower the registry found, where the car has none yet. */
  async function fillSpec(car: Car, info: PlateInfo | null) {
    const missing: Partial<Car> = {}
    if (car.engine_cc == null && info?.engineCc) missing.engine_cc = info.engineCc
    if (car.hp == null && info?.hp) missing.hp = info.hp
    if (!Object.keys(missing).length) return
    await store.update('cars', car.id, missing)
    await refresh()
  }

  return {
    async addCar(car: Omit<Car, 'id'>, km: number, licenceUntil: string | null) {
      const c: Car = { ...car, id: uid() }
      await store.insert('cars', c)
      await store.insert('readings', { id: uid(), car_id: c.id, km, date: todayIso(), source: 'start' })
      for (const it of defaultItems(c.id, km, licenceUntil)) if (STARTER.includes(it.kind)) await store.insert('items', it)
      await refresh()
      return c.id
    },
    /**
     * Reads the car's licence date from the registry again (after a test it moves a year on) and
     * moves the test reminder to it. Writes only when the date really changed. A car saved before
     * the engine size and horsepower were kept gets them now, if the registry has them.
     */
    async refreshTest(carId: string): Promise<{ until: string | null; changed: boolean }> {
      const car = getData().cars.find(c => c.id === carId)
      if (!car?.plate) return { until: null, changed: false }
      const info = await lookupPlate(car.plate)
      // a side errand: if it cannot be written now, the test date still moves, and it is tried next time
      await fillSpec(car, info).catch(() => {})
      const until = info?.licenceUntil ?? null
      const test = getData().items.find(i => i.car_id === carId && i.kind === 'test')
      if (!until || !test || test.due_date === until) return { until, changed: false }
      await store.update('items', test.id, { due_date: until })
      await refresh()
      return { until, changed: true }
    },
    /**
     * Looks the car up once more only for its engine size and horsepower, and keeps whichever of the
     * two it lacks. Throws when the registry cannot be reached, so the caller can try again later.
     */
    async fillSpec(carId: string) {
      const car = getData().cars.find(c => c.id === carId)
      if (!car?.plate) return
      await fillSpec(car, await lookupPlate(car.plate))
    },
    async updateCar(id: string, patch: Partial<Car>) {
      await store.update('cars', id, patch)
      await refresh()
    },
    async deleteCar(id: string) {
      const d = getData()
      const files = [...d.documents.filter(x => x.car_id === id).flatMap(x => x.files), ...d.services.filter(x => x.car_id === id).map(x => x.receipt)]
      for (const t of ['readings', 'items', 'services', 'documents', 'fuel'] as const)
        for (const r of d[t].filter(x => x.car_id === id)) await store.remove(t, r.id)
      await store.remove('cars', id)
      await store.vault.change(dropCode(id)).catch(() => {}) // offline: what stays is sealed, and no car points to it
      await store.share?.drop(id).catch(() => {})
      await dropFiles(files)
      await refresh()
    },
    /** Deletes every car and everything that belongs to it. */
    async resetAll() {
      const d = getData()
      await store.vault.change(() => null) // first: if it cannot be deleted now, nothing is
      await store.share?.clear()
      // only my own rows: a family member's cars stay theirs
      for (const t of ['readings', 'items', 'services', 'documents', 'fuel', 'cars'] as const)
        for (const r of d[t]) if (store.owns?.(t, r.id) !== false) await store.remove(t, r.id)
      await refresh()
    },
    async addReading(carId: string, km: number, source: ReadingSource) {
      await insertReading(carId, km, source)
      await refresh()
    },
    /** Saves the record, a km reading, and moves the next due point of the same kind. */
    async saveService(rec: Omit<ServiceRecord, 'id'>) {
      await store.insert('services', { ...rec, id: uid() })
      const later = readingsOf(rec.car_id).some(r => r.date > rec.date)
      const same = readingsOf(rec.car_id).some(r => r.date === rec.date && r.km === rec.km)
      if (!later && !same) {
        try {
          await insertReading(rec.car_id, rec.km, 'service', rec.date)
        } catch {
          // lower than the last reading: keep the record, skip the reading
        }
      }
      // A periodic service includes an oil change, so it moves both reminders.
      const kinds = rec.type === 'service' ? ['service', 'oil'] : [rec.type]
      for (const item of getData().items.filter(i => i.car_id === rec.car_id && kinds.includes(i.kind)))
        await store.update('items', item.id, {
          due_km: item.every_km ? rec.km + item.every_km : item.due_km,
          due_date: item.every_months ? addMonths(rec.date, item.every_months) : item.due_date,
          booked: null, // done: the appointment is over
        })
      await refresh()
    },
    /** Fix a mistyped reading. It must stay between its neighbours in time. */
    async updateReading(id: string, km: number) {
      const r = getData().readings.find(x => x.id === id)
      if (!r) return
      const others = readingsOf(r.car_id).filter(x => x.id !== id)
      const before = others.filter(x => x.date < r.date || (x.date === r.date && x.km <= r.km)).sort((a, b) => b.km - a.km)[0]
      const after = others.filter(x => x.date > r.date).sort((a, b) => a.km - b.km)[0]
      if (!Number.isFinite(km) || km < 0) throw new Error('מספר ק״מ לא תקין')
      if (before && km < before.km) throw new Error(`נמוך מהקריאה שלפניה (${before.km.toLocaleString('he-IL')})`)
      if (after && km > after.km) throw new Error(`גבוה מהקריאה שאחריה (${after.km.toLocaleString('he-IL')})`)
      await store.update('readings', id, { km: Math.round(km) })
      await refresh()
    },
    async deleteReading(id: string) {
      const r = getData().readings.find(x => x.id === id)
      if (!r) return
      if (readingsOf(r.car_id).length <= 1) throw new Error('זו הקריאה היחידה. אפשר לערוך אותה במקום למחוק.')
      await store.remove('readings', id)
      await refresh()
    },
    async updateService(id: string, patch: Partial<ServiceRecord>) {
      const before = getData().services.find(s => s.id === id)
      await store.update('services', id, patch)
      if (patch.receipt !== undefined && before?.receipt && before.receipt !== patch.receipt) await dropFiles([before.receipt]) // replaced
      const rec = before && { ...before, ...patch }
      // if this is still the latest service of its type, its (fixed) km and date set the next due point
      const latest =
        rec &&
        !getData().services.some(s => s.id !== id && s.car_id === rec.car_id && s.type === rec.type && (s.date > rec.date || (s.date === rec.date && s.km > rec.km)))
      if (rec && latest && (patch.km !== undefined || patch.date !== undefined || patch.type !== undefined)) {
        const kinds = rec.type === 'service' ? ['service', 'oil'] : [rec.type]
        for (const item of getData().items.filter(i => i.car_id === rec.car_id && kinds.includes(i.kind)))
          await store.update('items', item.id, {
            due_km: item.every_km ? rec.km + item.every_km : item.due_km,
            due_date: item.every_months ? addMonths(rec.date, item.every_months) : item.due_date,
            booked: null,
          })
      }
      await refresh()
    },
    async deleteService(id: string) {
      const receipt = getData().services.find(s => s.id === id)?.receipt
      await store.remove('services', id)
      await dropFiles([receipt])
      await refresh()
    },
    async saveItem(item: Item) {
      const exists = getData().items.some(i => i.id === item.id)
      if (exists) await store.update('items', item.id, item)
      else await store.insert('items', item)
      await refresh()
    },
    async deleteItem(id: string) {
      await store.remove('items', id)
      await refresh()
    },
    /** A licence or insurance expiry also sets the matching reminder. */
    async saveDocument(doc: CarDocument) {
      const before = getData().documents.find(d => d.id === doc.id)
      const exists = Boolean(before)
      if (exists) await store.update('documents', doc.id, doc)
      else await store.insert('documents', doc)
      const kind = doc.kind === 'licence' ? 'test' : doc.kind === 'insurance' ? 'insurance' : null
      const item = kind ? getData().items.find(i => i.car_id === doc.car_id && i.kind === kind) : undefined
      if (item && doc.expiry) await store.update('items', item.id, { due_date: doc.expiry, booked: null })
      await dropFiles((before?.files ?? []).filter(f => !doc.files.includes(f))) // files taken off this document
      await refresh()
    },
    async deleteDocument(id: string) {
      const files = getData().documents.find(d => d.id === id)?.files ?? []
      await store.remove('documents', id)
      await dropFiles(files)
      await refresh()
    },
    /** Saves a fill-up (new or edited). Its km, when given and the latest, is also a km reading. */
    async saveFuel(f: Fuel) {
      const exists = getData().fuel.some(x => x.id === f.id)
      // the same receipt twice (scanned again, or saved twice) is one fill-up
      if (!exists && findDuplicateFuel(getData().fuel, f)) throw new Error('התדלוק הזה כבר רשום. לא נוסף שוב.')
      if (exists) await store.update('fuel', f.id, f)
      else await store.insert('fuel', f)
      if (f.km && !exists) {
        const later = readingsOf(f.car_id).some(r => r.date > f.date)
        const same = readingsOf(f.car_id).some(r => r.date === f.date && r.km === f.km)
        if (!later && !same) await insertReading(f.car_id, f.km, 'fuel', f.date).catch(() => {}) // lower than the last: keep the fill-up only
      }
      await refresh()
    },
    async deleteFuel(id: string) {
      await store.remove('fuel', id)
      await refresh()
    },
    /** Deletes an uploaded file: takes it off its document or service, then removes the file itself. */
    async deleteFile(ref: string) {
      const d = getData()
      for (const doc of d.documents.filter(x => x.files.includes(ref)))
        await store.update('documents', doc.id, { files: doc.files.filter(f => f !== ref) })
      for (const s of d.services.filter(x => x.receipt === ref)) await store.update('services', s.id, { receipt: null })
      await store.removeFile?.(ref).catch(() => {}) // already gone is fine
      await refresh()
    },
    upload: (name: string, blob: Blob) => store.upload(name, blob),
    fileUrl: (ref: string) => store.fileUrl(ref),
  }
}

export type Actions = ReturnType<typeof makeActions>
