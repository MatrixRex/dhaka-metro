// n8ao ships no types. Only what post.ts uses.
declare module 'n8ao' {
  import type { Camera, Color, Scene, Texture } from 'three'
  import { Pass } from 'postprocessing'
  export class N8AOPostPass extends Pass {
    constructor(scene: Scene, camera: Camera, width?: number, height?: number)
    autoDetectTransparency: boolean
    depthTexture: Texture
    configuration: {
      aoRadius: number
      distanceFalloff: number
      intensity: number
      color: Color
      halfRes: boolean
      aoSamples: number
      denoiseSamples: number
      denoiseRadius: number
      gammaCorrection: boolean
      transparencyAware: boolean
    }
  }
}
