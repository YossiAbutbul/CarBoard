import type { Data, Table, Tables } from '../types'
import type { Change, SharedCodes, VaultRecord } from '../lib/vault'

export interface FamilyMember {
  uid: string
  name: string
}
export interface Family {
  id: string
  owner: string // who made it
  me: string
  title: string // the family's name, '' until someone names it
  members: FamilyMember[]
}
/** Sharing cars with family (cloud only). */
export interface FamilyApi {
  current(): Family | null
  create(name: string): Promise<void>
  invite(name: string): Promise<string> // an invite code, valid 7 days
  peek(code: string): Promise<{ family: string; name: string } | null> // who invited, if the code is valid
  join(code: string, name: string): Promise<void>
  leave(): Promise<void>
  rename(name: string): Promise<void>
  retitle(title: string): Promise<void> // any member can rename the family
}

/** The car codes' sealed record: this person's own. The store cannot read what is in it. */
export interface VaultStore {
  load(): Promise<VaultRecord | null>
  /** Applies a change to the record as it is now, in one step (null deletes it), and gives the result. */
  change(f: Change): Promise<VaultRecord | null>
}

/** Car codes between family members, sealed to each one (cloud only). The store cannot read them. */
export interface ShareApi {
  /** A member's public key; null until they have a vault. */
  keyOf(uid: string): Promise<string | null>
  /** Puts my public key out for the family. */
  publish(pub: string): Promise<void>
  /** What a member sealed to me. */
  from(owner: string): Promise<SharedCodes | null>
  /** What I sealed to others, by member. */
  mine(): Promise<Record<string, SharedCodes>>
  put(member: string, s: SharedCodes | null): Promise<void>
  /** Takes a car's code out of everything I sealed to others. */
  drop(carId: string): Promise<void>
  /** My vault is gone: so are my key and everything I sealed to others. */
  clear(): Promise<void>
}

export interface Store {
  mode: 'local' | 'cloud'
  userId?: string
  family?: FamilyApi
  vault: VaultStore
  share?: ShareApi
  /** False for a row of another family member (it is not deleted by "reset my data"). */
  owns?(table: Table, id: string): boolean
  loadAll(): Promise<Data>
  insert<T extends Table>(table: T, row: Tables[T]): Promise<void>
  update<T extends Table>(table: T, id: string, patch: Partial<Tables[T]>): Promise<void>
  remove(table: Table, id: string): Promise<void>
  /** Saves a file and returns a ref for fileUrl(). */
  upload(name: string, blob: Blob): Promise<string>
  fileUrl(ref: string): Promise<string>
  /** Deletes one uploaded file. */
  removeFile?(ref: string): Promise<void>
  /** Deletes every uploaded file (used by the reset in settings). */
  wipeFiles?(): Promise<void>
}

export const emptyData = (): Data => ({ cars: [], readings: [], items: [], services: [], documents: [], fuel: [] })
