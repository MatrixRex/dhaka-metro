declare module 'virtual:tree-assets' {
  import type { AtlasMeta } from '../../src/treegen/types'
  export const atlas: AtlasMeta
  export const files: {
    foliage: string
    barkBroad: string
    barkBroadNormal: string
    barkPalm: string
    barkPalmNormal: string
  }
}
