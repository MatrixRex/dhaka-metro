// Where the Studio keeps what is slow to make between page loads (src/keep.ts): the browser's own database, one
// place for each `part` of the program. What was made by other code than runs now is not given back: the dev server
// says which code a part has (vite-editor-plugin.ts). Works on the page and in workers. Without a database, or when
// anything goes wrong, everything is simply made again.
import type { Keeper, Kept } from '../../src/keep.ts'
import { line6 } from '../../src/route.ts'

export type KeepPart = 'roads' | 'live' | 'world'
const STORE = 'kept'

const request = <V>(r: IDBRequest<V>) =>
  new Promise<V>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })

/** The files were changed under an open page: what it makes from now on may be of either code. */
let mixed = false
import.meta.hot?.on('vite:beforeUpdate', () => (mixed = true))

export async function openKeeper(part: KeepPart): Promise<Keeper | undefined> {
  try {
    const [code, db] = await Promise.all([
      fetch(`/__editor/code-id?of=${part}`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))) as Promise<{ id: string }>,
      new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open('dhaka-studio.kept', 1)
        open.onupgradeneeded = () => open.result.createObjectStore(STORE)
        open.onsuccess = () => resolve(open.result)
        open.onerror = () => reject(open.error)
        open.onblocked = () => reject(new Error('blocked'))
      }),
    ])
    db.onversionchange = () => db.close()
    const place = (slot: string) => `${part}/${slot}`
    return {
      async get(slot) {
        try {
          const had = (await request(db.transaction(STORE).objectStore(STORE).get(place(slot)))) as (Kept & { code: string }) | undefined
          // The line may be another than the code has, while it is edited.
          return had?.code === `${code.id} ${line6.sign()}` ? had : undefined
        } catch {
          return undefined
        }
      },
      put(slot, sign, data) {
        if (mixed) return
        try {
          const t = db.transaction(STORE, 'readwrite')
          t.onabort = () => console.warn(`[kept] ${place(slot)} was not kept:`, t.error)
          t.objectStore(STORE).put({ code: `${code.id} ${line6.sign()}`, sign, data }, place(slot))
        } catch (e) {
          console.warn(`[kept] ${place(slot)} was not kept:`, e)
        }
      },
    }
  } catch (e) {
    console.warn('[kept] nothing is kept between page loads:', e)
    return undefined
  }
}
