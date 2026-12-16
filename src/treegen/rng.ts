// Seeded deterministic RNG used by every part of the tree generator.
export class Rng {
  private s: number
  constructor(seed: number) {
    this.s = (seed >>> 0) || 0x9e3779b9
  }
  /** mulberry32 */
  next(): number {
    let t = (this.s = (this.s + 0x6d2b79f5) | 0)
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next()
  }
  /** uniform integer in [a, b] */
  int(a: number, b: number): number {
    return Math.min(b, a + Math.floor(this.next() * (b - a + 1)))
  }
  sign(): number {
    return this.next() < 0.5 ? -1 : 1
  }
  chance(p: number): boolean {
    return this.next() < p
  }
  /** roughly gaussian in [-1, 1] (sum of two uniforms) */
  gauss(): number {
    return this.next() + this.next() - 1
  }
  pick<T>(arr: readonly T[]): T {
    return arr[Math.min(arr.length - 1, Math.floor(this.next() * arr.length))]
  }
  fork(): Rng {
    return new Rng(Math.floor(this.next() * 0xffffffff))
  }
}

/** Stable hash from strings/numbers to a 32-bit seed. */
export function hashSeed(...parts: (string | number)[]): number {
  let h = 2166136261 >>> 0
  for (const part of parts) {
    const s = String(part)
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i)
      h = Math.imul(h, 16777619)
    }
    h ^= 0xff
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

export function hash1(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123
  return s - Math.floor(s)
}
