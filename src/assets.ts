/** The address of a static file: its own path, or the copy embedded in the single-file build. */
export function assetUrl(path: string) {
  const embedded = (globalThis as { metroFiles?: Record<string, string> }).metroFiles?.[path]
  if (embedded) return embedded
  // Studio pages sit under /tools/, where the game's './' paths would miss public/.
  const inStudio = globalThis.location?.pathname.startsWith('/tools/')
  return inStudio ? path.replace(/^\.\//, '/') : path
}
