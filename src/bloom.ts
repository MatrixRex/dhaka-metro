// Bloom on whatever is bright, with its own first pass: postprocessing's threshold cannot
// tell a sunlit wall from haze that is just as bright, so this one also reads the depth and
// holds back what the fog has lifted, and only lets the sky glow softly.
import * as T from 'three'
import { BlendFunction, BloomEffect } from 'postprocessing'
import { HAZE_CURVE } from './agx'

const prefilter = () =>
  new T.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    blending: T.NoBlending,
    toneMapped: false,
    uniforms: {
      inputBuffer: { value: null as T.Texture | null },
      depthBuffer: { value: null as T.Texture | null },
      texel: { value: new T.Vector2() },
      cameraNear: { value: 0.1 },
      cameraFar: { value: 1000 },
      fogDensity: { value: 0 },
      threshold: { value: 1 },
      knee: { value: 0.4 },
      exposure: { value: 1 },
      sky: { value: 0.3 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = position.xy * 0.5 + 0.5;
        gl_Position = vec4(position.xy, 1.0, 1.0);
      }`,
    fragmentShader: `
      #include <packing>
      uniform sampler2D inputBuffer, depthBuffer;
      uniform vec2 texel;
      uniform float cameraNear, cameraFar, fogDensity, threshold, knee, exposure, sky;
      varying vec2 vUv;
      // Averaged with darker texels weighted up, so that one bright pixel does not flicker.
      vec4 tap(vec2 offset) {
        vec3 c = min(texture2D(inputBuffer, vUv + offset * texel).rgb, vec3(40.0));
        float w = 1.0 / (1.0 + max(c.r, max(c.g, c.b)) * 0.25);
        return vec4(c * w, w);
      }
      void main() {
        vec4 sum = tap(vec2(-0.5, -0.5)) + tap(vec2(0.5, -0.5)) + tap(vec2(-0.5, 0.5)) + tap(vec2(0.5, 0.5));
        vec3 color = sum.rgb / sum.a;
        float luma = max(dot(color, vec3(0.2126, 0.7152, 0.0722)), max(color.r, max(color.g, color.b)) * 0.55) * exposure;
        // Soft knee: nothing below, all of the excess above.
        float soft = clamp(luma - threshold + knee, 0.0, 2.0 * knee);
        float over = max(soft * soft / (4.0 * knee + 1e-4), luma - threshold);
        float share = over / max(luma, 1e-4);
        float depth = texture2D(depthBuffer, vUv).r;
        if (depth >= 0.99999) share *= sky;
        else {
          float z = -perspectiveDepthToViewZ(depth, cameraNear, cameraFar);
          float fog = pow(1.0 - exp(-fogDensity * fogDensity * z * z), ${HAZE_CURVE.toFixed(2)});
          share *= 1.0 - 0.95 * min(1.0, fog * 1.5);
        }
        gl_FragColor = vec4(color * share, 1.0);
      }`,
  })

export class GlowEffect extends BloomEffect {
  material = prefilter()
  private source = new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, depthBuffer: false })
  private quad = new T.Mesh(new T.PlaneGeometry(2, 2))
  private view = new T.Camera()

  constructor(levels: number) {
    super({ blendFunction: BlendFunction.ADD, mipmapBlur: true, levels, radius: 0.72, intensity: 1 })
    this.quad.material = this.material
    this.quad.frustumCulled = false
  }
  update(renderer: T.WebGLRenderer, inputBuffer: T.WebGLRenderTarget) {
    this.material.uniforms.inputBuffer.value = inputBuffer.texture
    renderer.setRenderTarget(this.source)
    renderer.render(this.quad, this.view)
    this.mipmapBlurPass.render(renderer, this.source, null)
  }
  setSize(width: number, height: number) {
    super.setSize(width, height)
    this.source.setSize(Math.max(1, width >> 1), Math.max(1, height >> 1))
    this.material.uniforms.texel.value.set(1 / width, 1 / height)
  }
  dispose() {
    this.source.dispose()
    this.quad.geometry.dispose()
    this.material.dispose()
    super.dispose()
  }
}
