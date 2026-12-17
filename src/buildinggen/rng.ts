// Small deterministic PRNG for the building generator.
// mulberry32: fast, good enough for layout choices, stable across platforms.

export function hashSeed(...parts: (number | string)[]): number {
  let h = 0x811c9dc5
  for (const p of parts) {
    const s = String(p)
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i)
      h = Math.imul(h, 0x01000193)
    }
    h ^= 0x9e3779b9
  }
  return h >>> 0
}

export class Rng {
  private s: number

  constructor(seed: number) {
    this.s = (seed >>> 0) || 0x9e3779b9
  }

  /** [0, 1) */
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0
    let t = this.s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  range(a: number, b: number): number {
    return a + (b - a) * this.next()
  }

  int(a: number, b: number): number {
    return a + Math.floor(this.next() * (b - a + 1))
  }

  chance(p: number): boolean {
    return this.next() < p
  }

  pick<T>(arr: readonly T[]): T {
    return arr[Math.min(arr.length - 1, Math.floor(this.next() * arr.length))]
  }

  /** symmetric jitter around 0 */
  jitter(amount: number): number {
    return (this.next() * 2 - 1) * amount
  }

  /** stable 0..1 value for a discrete key (used for per-bay decisions that must not depend on call order) */
  at(...key: (number | string)[]): number {
    return new Rng(hashSeed(this.s, ...key)).next()
  }
}
