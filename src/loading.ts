declare global {
  interface Window {
    metroProgress: (percent: number, stage: string, detail?: string) => void
    metroFailure: (error: unknown) => void
  }
}

// Allow a browser paint before each potentially expensive synchronous batch.
export async function stage(percent: number, label: string, detail?: string) {
  window.metroProgress(percent, label, detail)
  await new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))
}
