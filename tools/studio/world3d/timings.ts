// How long each stage of a World 3D mount takes: one table in the console per mount.
export function createTimings() {
  const began = performance.now()
  let last = began
  const rows: { step: string; ms: number; 'at ms': number }[] = []
  return {
    /**
     * Ends a step. A parallel step is one of several running side by side: it is measured from the
     * last step that was not, and the next step still counts from there.
     */
    mark(step: string, parallel = false) {
      const now = performance.now()
      rows.push({
        step: parallel ? '  | ' + step : step,
        ms: Math.round(now - last),
        'at ms': Math.round(now - began),
      })
      if (!parallel) last = now
    },
    log() {
      console.log(`[world3d] load timings (mount began ${Math.round(began)} ms after the page)`)
      console.table(rows)
      const out = window as unknown as { __world3dTimings?: unknown }
      out.__world3dTimings = { began: Math.round(began), rows }
    },
  }
}
