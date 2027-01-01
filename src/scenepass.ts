// Draws the world into a multisampled target of its own and hands the chain a plain copy of
// colour and depth. The chain's own buffers must not be multisampled: every pass that drew
// into them would resolve them again, which costs several milliseconds a time.
import * as T from 'three'
import { Pass } from 'postprocessing'

export class ScenePass extends Pass {
  readonly target: T.WebGLRenderTarget | null
  private world: T.Scene
  private view: T.Camera
  private copy: T.ShaderMaterial | null

  constructor(world: T.Scene, view: T.Camera, samples: number) {
    super('ScenePass')
    this.world = world
    this.view = view
    this.needsSwap = false
    // Always blit depth into EffectComposer.stableDepthTexture (including zero-MSAA FXAA/Off paths)
    // so HorizonPass, MotionBlurPass, and bloom prefilter never read a stale depth buffer.
    this.needsDepthBlit = true
    if (samples > 0) {
      this.target = new T.WebGLRenderTarget(1, 1, {
        type: T.HalfFloatType,
        samples,
        depthTexture: new T.DepthTexture(1, 1, T.FloatType),
      })
      this.copy = new T.ShaderMaterial({
        depthFunc: T.AlwaysDepth,
        depthWrite: true,
        blending: T.NoBlending,
        toneMapped: false,
        uniforms: {
          colour: { value: this.target.texture },
          depth: { value: this.target.depthTexture },
        },
        vertexShader: `void main() { gl_Position = vec4(position.xy, 1.0, 1.0); }`,
        fragmentShader: `
          uniform sampler2D colour, depth;
          void main() {
            ivec2 at = ivec2(gl_FragCoord.xy);
            gl_FragColor = texelFetch(colour, at, 0);
            gl_FragDepth = texelFetch(depth, at, 0).r;
          }`,
      })
      this.fullscreenMaterial = this.copy
    } else {
      // Zero-MSAA path: render straight into the composer buffer, skipping the extra HalfFloat+Depth copy.
      this.target = null
      this.copy = null
    }
  }

  render(renderer: T.WebGLRenderer, inputBuffer: T.WebGLRenderTarget) {
    if (this.target && this.copy) {
      renderer.setRenderTarget(this.target)
      renderer.clear()
      renderer.render(this.world, this.view)
      renderer.setRenderTarget(inputBuffer)
      renderer.render(this.scene, this.camera)
    } else {
      renderer.setRenderTarget(inputBuffer)
      renderer.clear()
      renderer.render(this.world, this.view)
    }
  }

  setSize(width: number, height: number) {
    this.target?.setSize(width, height)
  }

  dispose() {
    this.target?.depthTexture?.dispose()
    this.target?.dispose()
    this.copy?.dispose()
  }
}
