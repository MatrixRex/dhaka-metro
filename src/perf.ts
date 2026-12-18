type Counts = { calls: number; triangles: number }
type Info = { autoReset: boolean; reset(): void; render: object }

export type PerfSample = {
  frames: number
  p50: number
  p95: number
  cpu50: number
  cpu95: number
  draws: number
  drawsMax: number
  triangles: number
  trianglesMax: number
  scale: number
  frameMax: number
  /** Shader programs and lights, which must not change during play. */
  programs: number
  lights: number
}

declare global {
  interface Window {
    metroPerf: (clear?: boolean) => PerfSample
  }
}

const size = 1200

export function createPerf(renderer: { info: Info & { programs: unknown[] | null } }, lights: () => number) {
  const gaps: number[] = [],
    cpu: number[] = [],
    draws: number[] = [],
    triangles: number[] = []
  let start = 0,
    previous = 0,
    scale = 1
  renderer.info.autoReset = false

  const push = (ring: number[], v: number) => {
    ring.push(v)
    if (ring.length > size) ring.shift()
  }
  const at = (ring: number[], q: number) => {
    const sorted = [...ring].sort((a, b) => a - b)
    const v = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0
    return Math.round(v * 100) / 100
  }
  function begin() {
    renderer.info.reset()
    start = performance.now()
    // Gaps over a quarter second are pauses, not frames.
    if (previous && start - previous < 250) push(gaps, start - previous)
    previous = start
  }
  function end(renderScale: number) {
    const counts = renderer.info.render as Counts
    push(cpu, performance.now() - start)
    push(draws, counts.calls)
    push(triangles, counts.triangles)
    scale = renderScale
  }
  function sample(clear = false): PerfSample {
    const result = {
      frames: gaps.length,
      p50: at(gaps, 0.5),
      p95: at(gaps, 0.95),
      cpu50: at(cpu, 0.5),
      cpu95: at(cpu, 0.95),
      draws: at(draws, 0.5),
      drawsMax: at(draws, 1),
      triangles: at(triangles, 0.5),
      trianglesMax: at(triangles, 1),
      scale: Math.round(scale * 100) / 100,
      frameMax: at(gaps, 1),
      programs: renderer.info.programs?.length ?? 0,
      lights: lights(),
    }
    if (clear) gaps.length = cpu.length = draws.length = triangles.length = 0
    return result
  }
  window.metroPerf = sample
  if (new URLSearchParams(location.search).has('perf')) {
    const overlay = document.createElement('pre')
    overlay.style.cssText =
      'position:fixed;left:8px;top:96px;z-index:9;margin:0;padding:6px 9px;background:#000b;color:#8fc;font:11px/1.5 monospace;pointer-events:none'
    document.body.append(overlay)
    setInterval(() => {
      const s = sample()
      overlay.textContent = [
        'frame ' + s.p50 + ' / ' + s.p95 + ' ms',
        'cpu   ' + s.cpu50 + ' / ' + s.cpu95 + ' ms',
        'draws ' + s.draws + ' (max ' + s.drawsMax + ')',
        'tris  ' + s.triangles + ' (max ' + s.trianglesMax + ')',
        'scale ' + s.scale,
      ].join('\n')
    }, 500)
  }
  return { begin, end, sample }
}
