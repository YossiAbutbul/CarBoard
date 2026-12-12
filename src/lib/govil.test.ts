import { describe, expect, it } from 'vitest'
import { engineText, hpText, pickSpec } from './govil'

const rec = (shnat_yitzur: number, nefah_manoa: unknown, koah_sus: unknown, ramat_gimur = 'BASE') => ({ shnat_yitzur, nefah_manoa, koah_sus, ramat_gimur })

describe('pickSpec', () => {
  it('takes the one record of a full match', () => {
    expect(pickSpec([rec(2020, 1991, 211, 'C300E')], 2020, 'C300E')).toEqual({ engineCc: 1991, hp: 211 })
  })

  it('takes the nearest year when its own is not listed', () => {
    const recs = [rec(2015, 1400, 100), rec(2019, 1600, 130), rec(2023, 1500, 160)]
    expect(pickSpec(recs, 2020, null)).toEqual({ engineCc: 1600, hp: 130 })
  })

  it('takes any one when all trims agree', () => {
    expect(pickSpec([rec(2020, 1598, 123, 'A'), rec(2020, 1598, 123, 'B')], 2020, 'B')).toEqual({ engineCc: 1598, hp: 123 })
  })

  it("prefers the car's own trim when they differ, else the first", () => {
    const recs = [rec(2020, 1598, 123, 'COMFORT'), rec(2020, 1998, 184, 'SPORT')]
    expect(pickSpec(recs, 2020, 'SPORT')).toEqual({ engineCc: 1998, hp: 184 })
    expect(pickSpec(recs, 2020, ' SPORT ')).toEqual({ engineCc: 1998, hp: 184 })
    expect(pickSpec(recs, 2020, 'LUXURY')).toEqual({ engineCc: 1598, hp: 123 })
    expect(pickSpec(recs, 2020, null)).toEqual({ engineCc: 1598, hp: 123 })
  })

  it('turns 0, empty and non-numbers into nothing', () => {
    expect(pickSpec([rec(2022, 0, 204)], 2022, null)).toEqual({ engineCc: null, hp: 204 })
    expect(pickSpec([rec(2022, '', null)], 2022, null)).toBeNull()
    expect(pickSpec([rec(2022, 'abc', '150')], 2022, null)).toEqual({ engineCc: null, hp: 150 })
    expect(pickSpec([rec(2022, '1,598', 0)], 2022, null)).toEqual({ engineCc: 1598, hp: null })
  })

  it('skips records with neither value', () => {
    expect(pickSpec([rec(2020, 0, 0), rec(2018, 1200, 90)], 2020, null)).toEqual({ engineCc: 1200, hp: 90 })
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
