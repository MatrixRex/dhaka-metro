// Racing-game motion blur. While the camera rides the train, the surroundings are blurred
// by how far they move past it in a shutter's time (near things most), stretched a little
// towards the edges of the screen. Every smear runs the way its point really moves. The train writes a mark into the alpha of the frame as it
// is drawn, and those pixels stay sharp.
//
// Only the train's own travel counts: looking around, orbiting and zooming never smear.
import * as T from 'three'
import { Pass } from 'postprocessing'

const vertexShader = `
  varying vec2 vUv;
  void main() {
    vUv = position.xy * 0.5 + 0.5;
    gl_Position = vec4(position.xy, 1.0, 1.0);
  }`

/**
 * Has the material mark the pixels it covers as part of the train, with an alpha of 2.
 * Nothing else goes above 1, and glass blended over the train leaves it well above 1.
 */
export function markTrain(material: T.Material) {
  if (material.userData.train) return
  material.userData.train = true
  const compile = material.onBeforeCompile,
    key = material.customProgramCacheKey()
  material.customProgramCacheKey = () => key + ',train'
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer)
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      '#include <dithering_fragment>\n  gl_FragColor.a = 2.0;',
    )
  }
}

const blur = (samples: number) =>
  new T.ShaderMaterial({
    defines: { SAMPLES: samples },
    depthTest: false,
    depthWrite: false,
    blending: T.NoBlending,
    toneMapped: false,
    uniforms: {
      inputBuffer: { value: null as T.Texture | null },
      depthBuffer: { value: null as T.Texture | null },
      projection: { value: new T.Matrix4() },
      unprojection: { value: new T.Matrix4() },
      /** How far the camera travels in the shutter's time, in view space. */
      travel: { value: new T.Vector3() },
      /** How much longer the smear gets at the screen's edges. */
      rush: { value: 0 },
      longest: { value: 0.07 },
      aspect: { value: 1 },
    },
    vertexShader,
    fragmentShader: `
      uniform sampler2D inputBuffer, depthBuffer;
      uniform mat4 projection, unprojection;
      uniform vec3 travel;
      uniform float rush, longest, aspect;
      varying vec2 vUv;
      void main() {
        vec4 here = texture2D(inputBuffer, vUv);
        if (here.a > 1.35) {
          gl_FragColor = here;
          return;
        }
        float depth = texture2D(depthBuffer, vUv).r;
        if (depth <= 0.00001 || depth >= 0.99999) {
          gl_FragColor = here;
          return;
        }
        vec4 view = unprojection * vec4(vec3(vUv, min(depth, 0.999999)) * 2.0 - 1.0, 1.0);
        view.xyz /= view.w;
        // Where this point was in the view a shutter's time ago.
        vec3 then = view.xyz + travel;
        // Keep points in front of the camera without pushing near pixels back when travel is small.
        then.z = min(then.z, max(-0.3, view.z));
        vec4 clip = projection * vec4(then, 1.0);
        vec2 velocity = clip.w <= 1e-4 ? vec2(0.0) : vUv - (clip.xy / clip.w * 0.5 + 0.5);

        vec2 out_ = vUv - 0.5;
        float edge = smoothstep(0.22, 0.95, length(out_ * vec2(aspect, 1.0)) / length(vec2(aspect, 1.0) * 0.5));
        velocity *= 1.0 + rush * edge;

        float length_ = length(velocity * vec2(aspect, 1.0));
        velocity *= min(1.0, longest / max(length_, 1e-5));
        if (length_ < 0.0008) {
          gl_FragColor = here;
          return;
        }
        float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        vec3 sum = here.rgb;
        float weight = 1.0;
        for (int i = 0; i < SAMPLES; i++) {
          float t = (float(i) + jitter) / float(SAMPLES) - 0.5;
          vec4 s = texture2D(inputBuffer, vUv + velocity * t);
          // The train must not smear out over what passes behind it.
          float w = 1.0 - smoothstep(1.05, 1.6, s.a);
          sum += s.rgb * w;
          weight += w;
        }
        gl_FragColor = vec4(sum / weight, here.a);
      }`,
  })

export class MotionBlurPass extends Pass {
  material: T.ShaderMaterial
  constructor(samples: number) {
    super('MotionBlurPass')
    this.needsDepthTexture = true
    this.material = blur(samples)
    this.fullscreenMaterial = this.material
    this.enabled = false
  }
  setSamples(samples: number) {
    if (this.material.defines.SAMPLES === samples) return
    this.material.defines.SAMPLES = samples
    this.material.needsUpdate = true
  }
  setDepthTexture(depthTexture: T.Texture) {
    this.material.uniforms.depthBuffer.value = depthTexture
  }
  render(renderer: T.WebGLRenderer, inputBuffer: T.WebGLRenderTarget, outputBuffer: T.WebGLRenderTarget) {
    this.material.uniforms.inputBuffer.value = inputBuffer.texture
    renderer.setRenderTarget(this.renderToScreen ? null : outputBuffer)
    renderer.render(this.scene, this.camera)
  }
}
