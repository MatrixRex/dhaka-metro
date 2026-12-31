// What is slow to make and always comes out the same, kept from one page load to the next. The game has
// no place to keep it and makes everything itself; the Studio gives one (tools/studio/keep-db.ts).
// Every thing has a slot, and a sign that says what it was made from: another sign, and it is made again
// and takes the slot.

export type Kept = { sign: string; data: unknown }
export type Keeper = {
  get(slot: string): Promise<Kept | undefined>
  /** Copies the data before it returns, so that it may be changed or given away right after. */
  put(slot: string, sign: string, data: unknown): void
}

let keeper: Keeper | undefined
export function keepIn(place: Keeper | undefined) {
  keeper = place
}
export const keeperNow = () => keeper

/** What the slot has under this sign, or what `make` makes now. */
export async function kept<V>(slot: string, sign: string, make: () => V | Promise<V>): Promise<V> {
  const had = await keeper?.get(slot)
  if (had?.sign === sign) return had.data as V
  const made = await make()
  keeper?.put(slot, sign, made)
  return made
}

/** A short text for any plain data: numbers, texts, typed arrays, lists, maps and objects of them. */
export function signOf(...parts: unknown[]): string {
  let a = 0xdeadbeef,
    b = 0x41c6ce57,
    size = 0
  const word = (v: number) => {
    a = Math.imul(a ^ v, 2654435761)
    b = Math.imul(b ^ v, 1597334677)
    a ^= a >>> 15
    b ^= b >>> 13
    size++
  }
  const text = (s: string) => {
    word(s.length)
    for (let i = 0; i < s.length; i++) word(s.charCodeAt(i))
  }
  const walk = (v: unknown): void => {
    if (typeof v === 'string') return text(v)
    if (v === null || typeof v !== 'object') return text(typeof v + String(v))
    if (ArrayBuffer.isView(v)) {
      word(v.byteLength)
      const whole = v.byteOffset % 4 === 0 ? v.byteLength >> 2 : 0
      if (whole) for (const w of new Int32Array(v.buffer, v.byteOffset, whole)) word(w)
      for (const w of new Uint8Array(v.buffer, v.byteOffset + whole * 4, v.byteLength - whole * 4)) word(w)
      return
    }
    if (Array.isArray(v)) {
      word(v.length)
      return v.forEach(walk)
    }
    for (const [key, value] of v instanceof Map ? v : Object.entries(v)) {
      if (value === undefined) continue
      walk(key)
      walk(value)
    }
    word(7)
  }
  parts.forEach(walk)
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (a >>> 0).toString(36) + '-' + (b >>> 0).toString(36) + '-' + size.toString(36)
}
