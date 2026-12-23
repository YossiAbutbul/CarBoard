import { describe, expect, it } from 'vitest'
import { addPasskey, addShareKey, changePassword, createVault, dropCode, openWithPasskey, openWithPassword, pairLabel, passwordError, putNew, readCode, readShared, sealCode, sealFor, shareSource, type VaultRecord } from './vault'

const PASS = 'סוד-ארוך-123'
const secret = (n: number) => new Uint8Array(32).fill(n).buffer
async function withCode() {
  const v = await createVault(PASS)
  const record = (await sealCode(v, 'car-1', '4821#'))(v.record)!
  return { key: v.key, record }
}

describe('vault', () => {
  it('opens with the password and gives the code back', async () => {
    const { record } = await withCode()
    const key = await openWithPassword(JSON.parse(JSON.stringify(record)) as VaultRecord, PASS)
    expect(await readCode({ record, key }, 'car-1')).toBe('4821#')
    expect(await readCode({ record, key }, 'car-2')).toBeNull()
  })

  it('refuses a wrong password', async () => {
    const { record } = await withCode()
    await expect(openWithPassword(record, PASS + 'x')).rejects.toThrow('הסיסמה לא נכונה')
  })

  it('keeps nothing readable in the record, not even the length of the code', async () => {
    const { record, key } = await withCode()
    expect(JSON.stringify(record)).not.toContain('4821')
    const longer = (await sealCode({ record, key }, 'car-2', '12345678901234567890'))(record)!
    expect(longer.codes['car-2'].data.length).toBe(record.codes['car-1'].data.length)
  })

  it('refuses a code moved to another car, or changed', async () => {
    const { record, key } = await withCode()
    const moved = { ...record, codes: { 'car-2': record.codes['car-1'] } }
    await expect(readCode({ record: moved, key }, 'car-2')).rejects.toThrow()
    const c = record.codes['car-1']
    const changed = { ...record, codes: { 'car-1': { ...c, data: (c.data[0] === 'A' ? 'B' : 'A') + c.data.slice(1) } } }
    await expect(readCode({ record: changed, key }, 'car-1')).rejects.toThrow()
  })

  it('opens with a passkey secret, and not with another one', async () => {
    const v = await withCode()
    const record = (await addPasskey(v, 'pk', secret(1), 'localhost'))(v.record)!
    expect(await readCode({ record, key: await openWithPasskey(record, 'pk', secret(1)) }, 'car-1')).toBe('4821#')
    await expect(openWithPasskey(record, 'pk', secret(2))).rejects.toThrow()
    await expect(openWithPasskey(record, 'other', secret(1))).rejects.toThrow()
  })

  it('a new password replaces the old one and keeps the codes and passkeys', async () => {
    const v = await withCode()
    const withKey = (await addPasskey(v, 'pk', secret(1), 'localhost'))(v.record)!
    const record = (await changePassword({ record: withKey, key: v.key }, 'another-one-9'))(withKey)!
    await expect(openWithPassword(record, PASS)).rejects.toThrow()
    expect(await readCode({ record, key: await openWithPassword(record, 'another-one-9') }, 'car-1')).toBe('4821#')
    expect(await readCode({ record, key: await openWithPasskey(record, 'pk', secret(1)) }, 'car-1')).toBe('4821#')
  })

  it('a change goes into the record as it is now, never into a different vault', async () => {
    const v = await withCode()
    const add = await sealCode(v, 'car-2', '77')
    const meanwhile = (await sealCode(v, 'car-3', '88'))(v.record)! // another device
    expect(Object.keys(add(meanwhile)!.codes).sort()).toEqual(['car-1', 'car-2', 'car-3'])
    const other = await createVault(PASS)
    expect(() => add(other.record)).toThrow()
    expect(() => add(null)).toThrow()
    expect(() => putNew(other.record)(v.record)).toThrow()
  })

  it('drops one code, and leaves the record alone when there is none', async () => {
    const { record } = await withCode()
    expect(dropCode('car-1')(record)!.codes).toEqual({})
    expect(dropCode('car-9')(record)).toBe(record)
    expect(dropCode('car-1')(null)).toBeNull()
  })

  it('asks for a password that is not quickly guessed', () => {
    expect(passwordError('1234567')).toBeTruthy()
    expect(passwordError('1234567890')).toBeTruthy()
    expect(passwordError('aaaaaaaaaa')).toBeTruthy()
    expect(passwordError(PASS)).toBeNull()
  })
})

describe('codes for the family', () => {
  const label = pairLabel('ana', 'ben')
  async function member(password: string) {
    const v = await createVault(password)
    return { key: v.key, record: (await addShareKey(v))(v.record)! }
  }

  it('each member opens the code with a password of their own', async () => {
    const ben = await member('ben-own-pass-1')
    const shared = await sealFor(await withCode(), ben.record.share!.pub, label)
    expect(JSON.stringify(shared)).not.toContain('4821')
    const stored = JSON.parse(JSON.stringify(ben.record)) as VaultRecord
    const key = await openWithPassword(stored, 'ben-own-pass-1')
    expect(await readShared({ record: stored, key }, shared, 'car-1', label)).toBe('4821#')
    expect(await readShared({ record: stored, key }, shared, 'car-2', label)).toBeNull()
    await expect(openWithPassword(stored, PASS)).rejects.toThrow() // not with the owner's
  })

  it('does not open for anyone else, for another pair, or moved to another car', async () => {
    const ben = await member('ben-own-pass-1')
    const eli = await member('eli-own-pass-1')
    const shared = await sealFor(await withCode(), ben.record.share!.pub, label)
    expect(await readShared(eli, shared, 'car-1', label)).toBeNull()
    await expect(readShared(eli, { ...shared, to: eli.record.share!.pub }, 'car-1', label)).rejects.toThrow()
    await expect(readShared(ben, shared, 'car-1', pairLabel('dan', 'ben'))).rejects.toThrow()
    await expect(readShared(ben, { ...shared, codes: { 'car-2': shared.codes['car-1'] } }, 'car-2', label)).rejects.toThrow()
  })

  it('is made again when a code or the member’s key changed, and only then', async () => {
    const v = await withCode()
    const ben = await member('ben-own-pass-1')
    const pub = ben.record.share!.pub
    const { src } = await sealFor(v, pub, label)
    expect(await shareSource(v.record, pub)).toBe(src)
    const next = (await sealCode(v, 'car-1', '9999'))(v.record)!
    expect(await shareSource(next, pub)).not.toBe(src)
    expect(await shareSource(v.record, (await member('ben-new-pass-2')).record.share!.pub)).not.toBe(src)
  })

  it('a vault keeps the keys it has, and a new password keeps them working', async () => {
    const ben = await member('ben-own-pass-1')
    expect((await addShareKey(ben))(ben.record)).toBe(ben.record)
    const shared = await sealFor(await withCode(), ben.record.share!.pub, label)
    const record = (await changePassword(ben, 'ben-new-pass-2'))(ben.record)!
    expect(await readShared({ record, key: await openWithPassword(record, 'ben-new-pass-2') }, shared, 'car-1', label)).toBe('4821#')
  })
})
