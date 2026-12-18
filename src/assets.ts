/** The address of a static file: its own path, or the copy embedded in the single-file build. */
export function assetUrl(path: string) {
  return (globalThis as { metroFiles?: Record<string, string> }).metroFiles?.[path] ?? path
}
