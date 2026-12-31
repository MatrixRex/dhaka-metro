// Work written as a generator so that a page can do it a slice at a time.

/** All of the steps at once: what they come to. */
export function drain<T>(steps: Generator<void, T>): T {
  for (;;) {
    const next = steps.next()
    if (next.done) return next.value
  }
}
