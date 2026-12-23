import type { Store } from './store'
import { addShareKey, pairLabel, sealFor, shareSource, type OpenVault } from '../lib/vault'

/*
 * Keeping the family's copies of my car codes right. It takes an open vault, so it runs whenever
 * someone opens theirs: a member who set a password since then gets the codes the next time.
 */

/** The vault with its pair of keys, and the public one out for the family. */
export async function withShareKey(store: Store, v: OpenVault): Promise<OpenVault> {
  if (!store.share || !store.userId) return v
  const record = v.record.share ? v.record : (await store.vault.change(await addShareKey(v)))!
  if ((await store.share.keyOf(store.userId)) !== record.share!.pub) await store.share.publish(record.share!.pub)
  return { key: v.key, record }
}

/** Seals my codes to every member who has a vault, and takes back what went to anyone who left. */
export async function shareWithFamily(store: Store, v: OpenVault, members: string[]) {
  const { share, userId } = store
  if (!share || !userId) return
  const others = members.filter(m => m !== userId)
  const now = await share.mine()
  for (const gone of Object.keys(now).filter(m => !others.includes(m))) await share.put(gone, null)
  for (const m of others) {
    const to = await share.keyOf(m)
    if (to && now[m]?.src !== (await shareSource(v.record, to))) await share.put(m, await sealFor(v, to, pairLabel(userId, m)))
    else if (!to && now[m]) await share.put(m, null)
  }
}
