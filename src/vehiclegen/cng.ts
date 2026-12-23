export type CngVariant = 'projected' | 'classic'

export function cngVariant(search = globalThis.location?.search): CngVariant {
  return new URLSearchParams(search).get('cng') === 'classic' ? 'classic' : 'projected'
}
