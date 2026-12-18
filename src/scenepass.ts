// Draws the world into a multisampled target of its own and hands the chain a plain copy of
// colour and depth. The chain's own buffers must not be multisampled: every pass that drew
// into them would resolve them again, which costs several milliseconds a time.
import * as T from 'three'
import { Pass } from 'postprocessing'

export class ScenePass extends Pass {
  readonly target: T.WebGLRenderTarget
  private world: T.Scene
  private view: T.Camera
  private copy = new T.ShaderMaterial({
    depthFunc: T.AlwaysDepth,
    depthWrite: true,
    blending: T.NoBlending,
    toneMapped: false,
    uniforms: {
      colour: { value: null as T.Texture | null },
      depth: { value: null as T.Texture | null },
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

  constructor(world: T.Scene, view: T.Camera, samples: number) {
    super('ScenePass')
    this.world = world
    this.view = view
    this.needsSwap = false
    this.needsDepthBlit = true
    this.target = new T.WebGLRenderTarget(1, 1, {
      type: T.HalfFloatType,
      samples,
      depthTexture: new T.DepthTexture(1, 1, T.FloatType),
    })
    this.copy.uniforms.colour.value = this.target.texture
    this.copy.uniforms.depth.value = this.target.depthTexture
    this.fullscreenMaterial = this.copy
  }

  render(renderer: T.WebGLRenderer, inputBuffer: T.WebGLRenderTarget) {
    renderer.setRenderTarget(this.target)
    renderer.clear()
    renderer.render(this.world, this.view)
    renderer.setRenderTarget(inputBuffer)
    renderer.render(this.scene, this.camera)
  }

  setSize(width: number, height: number) {
    this.target.setSize(width, height)
  }

  dispose() {
    this.target.depthTexture?.dispose()
    this.target.dispose()
    this.copy.dispose()
  }
}
