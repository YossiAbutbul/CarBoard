import { describe, expect, it } from 'vitest'
import { engineText, hpText, pickSpec, specGroups, specOf, type CarProfile } from './govil'

const rec = (shnat_yitzur: number, nefah_manoa: unknown, koah_sus: unknown, ramat_gimur = 'BASE') => ({ shnat_yitzur, nefah_manoa, koah_sus, ramat_gimur })

describe('pickSpec', () => {
  it('takes the one record of a full match', () => {
    expect(pickSpec([rec(2020, 1991, 211, 'C300E')], 2020, 'C300E')).toMatchObject({ engineCc: 1991, hp: 211 })
  })

  it('takes the nearest year when its own is not listed', () => {
    const recs = [rec(2015, 1400, 100), rec(2019, 1600, 130), rec(2023, 1500, 160)]
    expect(pickSpec(recs, 2020, null)).toMatchObject({ engineCc: 1600, hp: 130 })
  })

  it('takes any one when all trims agree', () => {
    expect(pickSpec([rec(2020, 1598, 123, 'A'), rec(2020, 1598, 123, 'B')], 2020, 'B')).toMatchObject({ engineCc: 1598, hp: 123 })
  })

  it("prefers the car's own trim when they differ, else the first", () => {
    const recs = [rec(2020, 1598, 123, 'COMFORT'), rec(2020, 1998, 184, 'SPORT')]
    expect(pickSpec(recs, 2020, 'SPORT')).toMatchObject({ engineCc: 1998, hp: 184 })
    expect(pickSpec(recs, 2020, ' SPORT ')).toMatchObject({ engineCc: 1998, hp: 184 })
    expect(pickSpec(recs, 2020, 'LUXURY')).toMatchObject({ engineCc: 1598, hp: 123 })
    expect(pickSpec(recs, 2020, null)).toMatchObject({ engineCc: 1598, hp: 123 })
  })

  it('turns 0, empty and non-numbers into nothing', () => {
    expect(pickSpec([rec(2022, 0, 204)], 2022, null)).toMatchObject({ engineCc: null, hp: 204 })
    expect(pickSpec([rec(2022, '', null)], 2022, null)).toBeNull()
    expect(pickSpec([rec(2022, 'abc', '150')], 2022, null)).toMatchObject({ engineCc: null, hp: 150 })
    expect(pickSpec([rec(2022, '1,598', 0)], 2022, null)).toMatchObject({ engineCc: 1598, hp: null })
  })

  it('skips records with neither value', () => {
    expect(pickSpec([rec(2020, 0, 0), rec(2018, 1200, 90)], 2020, null)).toMatchObject({ engineCc: 1200, hp: 90 })
  })

  it('gives nothing for no records', () => {
    expect(pickSpec([], 2020, null)).toBeNull()
  })
})

describe('engineText / hpText', () => {
  it('formats cc and hp', () => {
    expect(engineText({ engineCc: 1991, fuel: 'בנזין' })).toBe('1,991 סמ״ק')
    expect(hpText({ hp: 211 })).toBe('211 כ״ס')
  })
  it('says חשמלי for an electric car with no engine size', () => {
    expect(engineText({ engineCc: null, fuel: 'חשמל' })).toBe('חשמלי')
    expect(engineText({ engineCc: null, fuel: 'בנזין' })).toBeNull()
    expect(hpText({ hp: null })).toBeNull()
  })
})

describe('specOf', () => {
  it('reads the model registry fields', () => {
    const r = { nefah_manoa: 1598, koah_sus: 123, automatic_ind: 1, hanaa_nm: '4X2', mispar_moshavim: 5, mispar_dlatot: '5', mishkal_kolel: 1850, kosher_grira_im_blamim: 1500, kosher_grira_bli_blamim: 0, mispar_kariot_avir: 7, CO2_WLTP: 128 }
    expect(specOf(r)).toEqual({ engineCc: 1598, hp: 123, gearbox: 'אוטומטית', drive: '4X2', seats: 5, doors: 5, weightKg: 1850, towBrakedKg: 1500, towUnbrakedKg: null, airbags: 7, co2: 128 })
  })
  it('a manual gearbox, an older CO₂ field, and nothing for fields it lacks', () => {
    expect(specOf({ automatic_ind: 0, kamut_CO2: 140 })).toMatchObject({ gearbox: 'ידנית', co2: 140, seats: null, drive: null })
    expect(specOf({}).gearbox).toBeNull()
  })
})

describe('pickSpec trims', () => {
  it("takes the car's own trim even when engine and horsepower agree", () => {
    const recs = [
      { shnat_yitzur: 2020, nefah_manoa: 1598, koah_sus: 123, ramat_gimur: 'A', mispar_kariot_avir: 2 },
      { shnat_yitzur: 2020, nefah_manoa: 1598, koah_sus: 123, ramat_gimur: 'B', mispar_kariot_avir: 7 },
    ]
    expect(pickSpec(recs, 2020, 'B')?.airbags).toBe(7)
  })
})

describe('specGroups', () => {
  const base = { engineCc: null, hp: null, fuel: null, spec: null, safety: null, pollution: null, engineCode: null, rearTyres: null } as unknown as CarProfile
  it('leaves out what is unknown, and groups left empty', () => {
    expect(specGroups(base)).toEqual([])
    expect(specGroups({ ...base, hp: 120 } as CarProfile).map(g => g.title)).toEqual(['מנוע וביצועים'])
  })
  it('formats each row, in groups, with a hint where it is not obvious', () => {
    const p = {
      ...base,
      engineCc: 1991,
      hp: 211,
      spec: { engineCc: 1991, hp: 211, gearbox: 'אוטומטית', drive: null, seats: 5, doors: null, weightKg: 2300, towBrakedKg: 1800, towUnbrakedKg: 750, airbags: null, co2: 41 },
      safety: 0,
      pollution: 3,
      rearTyres: '245/40R18',
    } as CarProfile
    const flat = (g: ReturnType<typeof specGroups>) => g.map(x => [x.title, x.rows.map(r => [r.k, r.v])])
    expect(flat(specGroups(p))).toEqual([
      ['מנוע וביצועים', [['נפח מנוע', '1,991 סמ״ק'], ['כוח סוס', '211 כ״ס'], ['תיבת הילוכים', 'אוטומטית']]],
      ['מידות ומשקל', [['מושבים', '5'], ['משקל כולל', '2,300 ק״ג'], ['כושר גרירה', '1,800 ק״ג עם בלמים · 750 בלי'], ['צמיג אחורי', '245/40R18']]],
      ['בטיחות וסביבה', [['מערכות בטיחות', '0 מתוך 8'], ['קבוצת זיהום', '3 מתוך 15'], ['פליטת CO₂', '41 גר׳/ק״מ']]],
    ])
    const safety = specGroups(p)[2].rows
    expect(safety[0].hint).toMatch(/0 עד 8/)
    expect(safety[1].hint).toMatch(/15/)
    expect(safety[2].hint).toBeUndefined()
  })
})
