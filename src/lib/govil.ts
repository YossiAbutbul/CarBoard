import { fmtNum } from './i18n'

// data.gov.il – public registry of private vehicles (no key, CORS open)
const RESOURCE = '053cea08-09bc-40ec-8f7a-156f0677aff3'

export interface PlateInfo {
  plate: string
  make: string
  model: string
  year: number | null
  color: string | null
  fuel: string | null
  tyres: string | null
  licenceUntil: string | null
  lastTest: string | null
  engineCc: number | null // engine size, cc (none for an electric car)
  hp: number | null // horsepower, as the model registry gives it
}

export const plateDigits = (plate: string) => plate.replace(/\D/g, '')

export function formatPlate(plate: string) {
  const d = plateDigits(plate)
  if (d.length === 7) return `${d.slice(0, 2)}-${d.slice(2, 5)}-${d.slice(5)}`
  if (d.length === 8) return `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}`
  return d
}

/**
 * The plate as it is typed: 7 digits read xx-xxx-xx, and the 8th switches to xxx-xx-xxx.
 * A dash appears only once a digit follows it, so deleting stays natural.
 */
export function typingPlate(s: string) {
  const d = plateDigits(s).slice(0, 8)
  const sizes = d.length === 8 ? [3, 2, 3] : [2, 3, 2]
  const out: string[] = []
  let i = 0
  for (const n of sizes) {
    if (i >= d.length) break
    out.push(d.slice(i, i + n))
    i += n
  }
  return out.join('-')
}

/** Manufacturer names come with a country suffix: "קיה ד. קוריאה" → "קיה". */
const cleanMake = (s: string) => s.split(/\s+/).filter(w => !w.includes('.') && !/יפן|קורי(אה)?|גרמניה|צרפת|ארה"ב|סין|צ'כיה|ספרד|אנגליה|איטליה|טורקיה|הודו|תאילנד|רומניה|שוודיה|מ[כק]סיקו|סלובקיה|הונגריה|פולין|בלגיה|הולנד|אוסטריה|פורטוגל|דרום|אפריקה/.test(w)).join(' ') || s

export async function lookupPlate(plate: string): Promise<PlateInfo | null> {
  const digits = plateDigits(plate)
  if (digits.length < 5) return null
  const r = (await records(RESOURCE, digits))[0]
  if (!r) return null
  // the engine and horsepower come from another registry; without them the plate is still found
  const spec = await lookupSpec(r).catch(() => null)
  return {
    plate: formatPlate(digits),
    make: cleanMake(String(r.tozeret_nm ?? '').trim()),
    model: String(r.kinuy_mishari ?? r.degem_nm ?? '').trim(),
    year: r.shnat_yitzur ? Number(r.shnat_yitzur) : null,
    color: (r.tzeva_rechev as string) ?? null,
    fuel: (r.sug_delek_nm as string) ?? null,
    tyres: (r.zmig_kidmi as string) ?? null,
    licenceUntil: r.tokef_dt ? String(r.tokef_dt).slice(0, 10) : null,
    lastTest: r.mivchan_acharon_dt ? String(r.mivchan_acharon_dt).slice(0, 10) : null,
    engineCc: spec?.engineCc ?? null,
    hp: spec?.hp ?? null,
  }
}

// the registry's history of each car, and its changes of ownership (also data.gov.il, no key)
const HISTORY = '56063a99-8a3e-4ff4-912e-5966c0279bad'
const OWNERS = 'bb2355dc-9ec7-4f06-9c3f-3344672171da'
// the importers' official price of each model when new, by year (Ministry of Transport, also open data)
const NEW_PRICES = '39f455bf-6db0-4926-859d-017f34eacbcb'
// each model's specification by trim and year (the WLTP model registry): engine, gearbox, seats, towing…
const SPECS = '142afde2-6228-49f9-8a29-9b6c3a0cbe40'

/** A positive whole number from the registry, or null for 0, empty or anything not a number. */
const positive = (v: unknown) => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/,/g, '').trim())
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null
}

/** A model's specification, from its record in the model registry (each field null when not given). */
export interface CarSpec {
  engineCc: number | null // cc
  hp: number | null
  gearbox: string | null // אוטומטית / ידנית
  drive: string | null // as the registry names it, e.g. 4X4
  seats: number | null
  doors: number | null
  weightKg: number | null // the total weight allowed
  towBrakedKg: number | null // what it may tow, a trailer with brakes
  towUnbrakedKg: number | null // …and without
  airbags: number | null
  co2: number | null // g/km
}

const text = (v: unknown) => (v == null || String(v).trim() === '' ? null : String(v).trim())

/** The fields of one model-registry record. Names the registry does not have simply come out null. */
export function specOf(r: Record<string, unknown>): CarSpec {
  const auto = text(r.automatic_ind)
  return {
    engineCc: positive(r.nefah_manoa),
    hp: positive(r.koah_sus),
    gearbox: auto === '1' ? 'אוטומטית' : auto === '0' ? 'ידנית' : null,
    drive: text(r.hanaa_nm),
    seats: positive(r.mispar_moshavim),
    doors: positive(r.mispar_dlatot),
    weightKg: positive(r.mishkal_kolel),
    towBrakedKg: positive(r.kosher_grira_im_blamim),
    towUnbrakedKg: positive(r.kosher_grira_bli_blamim),
    airbags: positive(r.mispar_kariot_avir),
    co2: positive(r.CO2_WLTP) ?? positive(r.kamut_CO2),
  }
}

/**
 * A car's specification, from the model registry's records of its model: the records of its year, or
 * of the nearest year listed; of those, the one of its trim, else the first. Records with neither an
 * engine size nor horsepower are skipped. Null when nothing is left.
 */
export function pickSpec(recs: Record<string, unknown>[], year: number | null, trim: string | null): CarSpec | null {
  const usable = recs.filter(r => positive(r.nefah_manoa) != null || positive(r.koah_sus) != null)
  if (!usable.length) return null
  const gap = (r: Record<string, unknown>) => (year == null ? 0 : positive(r.shnat_yitzur) == null ? Infinity : Math.abs(Number(r.shnat_yitzur) - year))
  const nearest = Math.min(...usable.map(gap))
  const same = usable.filter(r => gap(r) === nearest)
  const norm = (v: unknown) => String(v ?? '').trim()
  return specOf((trim && same.find(r => norm(r.ramat_gimur) === norm(trim))) || same[0])
}

/** The model registry's records for a car's model: by all four keys, or without the year when that finds none. */
async function specRecords(r: Record<string, unknown>) {
  if (r.tozeret_cd == null || r.degem_cd == null) return []
  const keys: Record<string, unknown> = { tozeret_cd: r.tozeret_cd, degem_cd: r.degem_cd }
  if (r.sug_degem != null && String(r.sug_degem).trim() !== '') keys.sug_degem = r.sug_degem
  if (r.shnat_yitzur != null) {
    const exact = await search(SPECS, { ...keys, shnat_yitzur: r.shnat_yitzur }, 100)
    if (exact.length) return exact
  }
  return search(SPECS, keys, 100)
}

/** A car's specification, from its record in the private-car registry. */
async function lookupSpec(r: Record<string, unknown>) {
  return pickSpec(await specRecords(r), r.shnat_yitzur ? Number(r.shnat_yitzur) : null, r.ramat_gimur == null ? null : String(r.ramat_gimur))
}

/** The engine as a line: its size in cc, or "חשמלי" for an electric car with none; null when unknown. */
export const engineText = (p: { engineCc: number | null; fuel: string | null }) =>
  p.engineCc ? `${fmtNum(p.engineCc)} סמ״ק` : p.fuel?.trim() === 'חשמל' ? 'חשמלי' : null
export const hpText = (p: { hp: number | null }) => (p.hp ? `${fmtNum(p.hp)} כ״ס` : null)
const kg = (n: number) => `${fmtNum(n)} ק״ג`

/** A row of the specification: a label, its value, and a line saying what it means when that is not obvious. */
export type SpecRow = { k: string; v: string; hint?: string }

/** The specification in titled groups, in reading order; empty values, and groups left empty, are left out. */
export function specGroups(p: CarProfile): { title: string; rows: SpecRow[] }[] {
  const s = p.spec
  const tow = s?.towBrakedKg ? `${kg(s.towBrakedKg)} עם בלמים${s.towUnbrakedKg ? ` · ${fmtNum(s.towUnbrakedKg)} בלי` : ''}` : s?.towUnbrakedKg ? `${kg(s.towUnbrakedKg)} בלי בלמים` : null
  const row = (k: string, v: string | null | undefined, hint?: string): SpecRow | null => (v ? { k, v, ...(hint ? { hint } : {}) } : null)
  const groups = [
    {
      title: 'מנוע וביצועים',
      rows: [
        row('נפח מנוע', engineText(p)),
        row('כוח סוס', hpText(p)),
        row('תיבת הילוכים', s?.gearbox),
        row('הנעה', s?.drive),
        row('דגם מנוע', p.engineCode),
      ],
    },
    {
      title: 'מידות ומשקל',
      rows: [
        row('מושבים', s?.seats ? String(s.seats) : null),
        row('דלתות', s?.doors ? String(s.doors) : null),
        row('משקל כולל', s?.weightKg ? kg(s.weightKg) : null),
        row('כושר גרירה', tow),
        row('צמיג אחורי', p.rearTyres),
      ],
    },
    {
      title: 'בטיחות וסביבה',
      rows: [
        row('כריות אוויר', s?.airbags ? String(s.airbags) : null),
        row('מערכות בטיחות', p.safety != null ? `${p.safety} מתוך 8` : null, 'מדד משרד התחבורה למערכות סיוע לנהג, מ־0 עד 8. משפיע על ההנחה בביטוח.'),
        row('קבוצת זיהום', p.pollution ? `${p.pollution} מתוך 15` : null, 'מדד משרד התחבורה לזיהום אוויר, מ־1 (הנקי ביותר) עד 15.'),
        row('פליטת CO₂', s?.co2 ? `${fmtNum(s.co2)} גר׳/ק״מ` : null),
      ],
    },
  ]
  return groups.map(g => ({ title: g.title, rows: g.rows.filter((r): r is SpecRow => r != null) })).filter(g => g.rows.length > 0)
}

/** What a buyer (or a price list) asks about a car: its trim, its past owners, its km at the last test. */
export interface CarProfile extends PlateInfo {
  trim: string | null
  onRoad: string | null // YYYY-MM
  ownership: string | null // now: פרטי, ליסינג, השכרה...
  firstRegistered: string | null // YYYY-MM-DD
  origin: string | null // how it started: פרטי, החכר (leasing)...
  testKm: number | null // the odometer at its last yearly test
  changes: string[] // structural change, LPG, colour, tyres
  owners: { date: string; type: string }[] // each change of ownership, oldest first (YYYY-MM)
  newPrice: { price: number; year: number; importer: string | null } | null // its list price when new
  spec: CarSpec | null // the model registry's specification of its model and trim
  safety: number | null // the safety-equipment level, 0–8 (insurers use it)
  pollution: number | null // the pollution group, 1 (cleanest) – 15
  engineCode: string | null // the engine's model code
  rearTyres: string | null // the rear tyre size, when it is not the front one's
}

async function records(resource: string, digits: string, limit = 1) {
  return search(resource, { mispar_rechev: Number(digits) }, limit)
}
async function search(resource: string, filters: Record<string, unknown>, limit: number) {
  const q = new URLSearchParams({ resource_id: resource, filters: JSON.stringify(filters), limit: String(limit) })
  const res = await fetch(`https://data.gov.il/api/3/action/datastore_search?${q}`)
  if (!res.ok) throw new Error(`data.gov.il ${res.status}`)
  return ((await res.json())?.result?.records ?? []) as Record<string, unknown>[]
}

/** Everything the public registry knows about a car, by its plate (null: no such private car). */
export async function lookupProfile(plate: string): Promise<CarProfile | null> {
  const digits = plateDigits(plate)
  if (digits.length < 5) return null
  const [main, history, owners] = await Promise.all([records(RESOURCE, digits), records(HISTORY, digits), records(OWNERS, digits, 50)])
  const r = main[0]
  if (!r) return null
  // the same model's price list, by the registry's own codes: its year, or the nearest one listed
  const year = r.shnat_yitzur ? Number(r.shnat_yitzur) : null
  // …and its engine and horsepower from the model registry, at the same time; either may fail alone
  const [prices, spec] = await Promise.all([
    r.tozeret_cd != null && r.degem_cd != null ? search(NEW_PRICES, { tozeret_cd: r.tozeret_cd, degem_cd: r.degem_cd }, 100).catch(() => []) : [],
    lookupSpec(r).catch(() => null),
  ])
  const listed = prices
    .filter(x => typeof x.mehir === 'number' && (x.mehir as number) > 0)
    .sort((a, b) => Math.abs(Number(a.shnat_yitzur) - (year ?? 0)) - Math.abs(Number(b.shnat_yitzur) - (year ?? 0)))[0]
  const h = history[0] ?? {}
  const str = (v: unknown) => (v == null || String(v).trim() === '' ? null : String(v).trim())
  // a month as YYYY-MM, from 202410, "2021-8" or "2021-08-01"
  const ym = (v: unknown) => {
    const s = String(v ?? '')
    const m = /^(\d{4})-?(\d{1,2})/.exec(s)
    return m ? `${m[1]}-${m[2].padStart(2, '0')}` : ''
  }
  // the registry's words for how a car is owned, as people say them
  const owned = (v: unknown) => {
    const s = str(v)
    return s === 'החכר' ? 'ליסינג' : s
  }
  const changes = [
    h.shinui_mivne_ind === 1 && 'שינוי מבנה',
    h.gapam_ind === 1 && 'הסבה לגפ״מ',
    h.shnui_zeva_ind === 1 && 'שינוי צבע',
    h.shinui_zmig_ind === 1 && 'שינוי מידת צמיגים',
  ].filter((x): x is string => Boolean(x))
  return {
    plate: formatPlate(digits),
    make: cleanMake(String(r.tozeret_nm ?? '').trim()),
    model: String(r.kinuy_mishari ?? r.degem_nm ?? '').trim(),
    year: r.shnat_yitzur ? Number(r.shnat_yitzur) : null,
    color: str(r.tzeva_rechev),
    fuel: str(r.sug_delek_nm),
    tyres: str(r.zmig_kidmi),
    licenceUntil: r.tokef_dt ? String(r.tokef_dt).slice(0, 10) : null,
    lastTest: r.mivchan_acharon_dt ? String(r.mivchan_acharon_dt).slice(0, 10) : null,
    trim: str(r.ramat_gimur),
    onRoad: str(r.moed_aliya_lakvish) ? ym(r.moed_aliya_lakvish) : null,
    ownership: owned(r.baalut),
    firstRegistered: h.rishum_rishon_dt ? String(h.rishum_rishon_dt).slice(0, 10) : null,
    origin: owned(h.mkoriut_nm),
    testKm: typeof h.kilometer_test_aharon === 'number' && h.kilometer_test_aharon > 0 ? h.kilometer_test_aharon : null,
    changes,
    owners: owners
      .map(o => ({ date: ym(o.baalut_dt), type: owned(o.baalut) ?? '' }))
      .filter(o => o.date)
      .sort((a, b) => (a.date < b.date ? -1 : 1)),
    newPrice: listed ? { price: listed.mehir as number, year: Number(listed.shnat_yitzur), importer: str(listed.shem_yevuan) } : null,
    engineCc: spec?.engineCc ?? null,
    hp: spec?.hp ?? null,
    spec,
    // 0 is a real level here (no safety equipment); only empty is unknown
    safety: text(r.ramat_eivzur_betihuty) != null && Number.isFinite(Number(r.ramat_eivzur_betihuty)) ? Number(r.ramat_eivzur_betihuty) : null,
    pollution: positive(r.kvutzat_zihum),
    engineCode: text(r.degem_manoa),
    rearTyres: text(r.zmig_ahori) && text(r.zmig_ahori) !== text(r.zmig_kidmi) ? text(r.zmig_ahori) : null,
  }
}
