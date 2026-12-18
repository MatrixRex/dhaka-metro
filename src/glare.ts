// Faked glare: a star and streaks drawn over the sun, the trains' lamps and the station lamps.
// Each is one instanced quad that looks up the depth under its source, so it fades out as
// the source goes behind something.
import * as T from 'three'
import { Pass } from 'postprocessing'

const MOST = 256

export type Glare = {
  /** In render space. */
  at: T.Vector3
  colour: T.Color
  power: number
  /** Radius of the halo as a share of the screen's height. */
  size: number
  /** Strength of the long sideways streak, and of the six-point star. */
  streak: number
  star: number
  /** The sun shows only where nothing at all has been drawn. */
  sun?: boolean
}

export class GlarePass extends Pass {
  private geometry = new T.InstancedBufferGeometry()
  private at = new T.InstancedBufferAttribute(new Float32Array(MOST * 3), 3).setUsage(T.DynamicDrawUsage)
  private tint = new T.InstancedBufferAttribute(new Float32Array(MOST * 3), 3).setUsage(T.DynamicDrawUsage)
  private shape = new T.InstancedBufferAttribute(new Float32Array(MOST * 4), 4).setUsage(T.DynamicDrawUsage)
  private count = 0
  private material: T.ShaderMaterial
  private view: T.PerspectiveCamera

  constructor(view: T.PerspectiveCamera) {
    super('GlarePass')
    this.view = view
    this.needsSwap = false
    this.needsDepthTexture = true
    this.material = new T.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: T.AdditiveBlending,
      toneMapped: false,
      uniforms: {
        depthBuffer: { value: null as T.Texture | null },
        viewing: { value: new T.Matrix4() },
        lens: { value: new T.Matrix4() },
        cameraNear: { value: 0.1 },
        cameraFar: { value: 1000 },
        aspect: { value: 1 },
      },
      vertexShader: `
        #include <packing>
        attribute vec3 at, tint;
        attribute vec4 shape;
        uniform sampler2D depthBuffer;
        uniform mat4 viewing, lens;
        uniform float cameraNear, cameraFar, aspect;
        varying vec2 point;
        varying vec3 colour;
        varying vec2 streaks;
        void main() {
          vec4 eye = viewing * vec4(at, 1.0);
          vec4 clip = lens * eye;
          vec2 ndc = clip.xy / clip.w;
          float shown = 0.0;
          if (clip.w > cameraNear && max(abs(ndc.x), abs(ndc.y)) < 1.25) {
            for (int i = 0; i < 9; i++) {
              float a = float(i) * 0.785398;
              vec2 offset = i == 8 ? vec2(0.0) : vec2(cos(a), sin(a)) * (shape.w > 0.5 ? 0.012 : 0.004);
              vec2 uv = ndc * 0.5 + 0.5 + offset * vec2(1.0 / aspect, 1.0);
              // Off the screen nothing can be tested. A lamp there is taken to be mostly in
              // view; the sun is not, or its streaks would cross the inside of the cabin.
              if (min(uv.x, uv.y) < 0.0 || max(uv.x, uv.y) > 1.0) {
                shown += shape.w > 0.5 ? 0.0 : 0.6;
                continue;
              }
              float depth = texture2D(depthBuffer, uv).r;
              if (shape.w > 0.5) shown += step(0.99999, depth);
              else shown += step(-eye.z - 0.45, -perspectiveDepthToViewZ(depth, cameraNear, cameraFar));
            }
          }
          shown /= 9.0;
          colour = tint * shown;
          streaks = shape.yz;
          // The quad is wider than it is tall when there is a sideways streak to hold.
          vec2 reach = vec2(shape.y > 0.0 ? 4.0 : 1.0, 1.0);
          point = position.xy * reach;
          gl_Position = shown > 0.0
            ? vec4(ndc + point * shape.x * 2.0 * vec2(1.0 / aspect, 1.0), 0.0, 1.0)
            : vec4(2.0, 2.0, 2.0, 1.0);
        }`,
      fragmentShader: `
        varying vec2 point;
        varying vec3 colour;
        varying vec2 streaks;
        float ray(vec2 p, float angle) {
          vec2 d = vec2(cos(angle), sin(angle));
          return exp(-abs(p.x * d.y - p.y * d.x) * 70.0) * exp(-abs(dot(p, d)) * 4.2);
        }
        void main() {
          float r = length(point);
          float light = exp(-r * r * 90.0) + 0.3 * exp(-r * 7.5) * (1.0 - smoothstep(0.7, 1.0, r));
          light += streaks.y * 0.6 * (ray(point, 0.26) + ray(point, 1.31) + ray(point, 2.36))
            * (1.0 - smoothstep(0.7, 1.0, r));
          light += streaks.x * exp(-abs(point.y) * 75.0) * exp(-abs(point.x) * 1.5)
            * (1.0 - smoothstep(2.6, 4.0, abs(point.x)));
          gl_FragColor = vec4(colour * light, 1.0);
        }`,
    })
    this.geometry.setAttribute(
      'position',
      new T.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3),
    )
    this.geometry.setIndex([0, 1, 2, 0, 2, 3])
    this.geometry.setAttribute('at', this.at)
    this.geometry.setAttribute('tint', this.tint)
    this.geometry.setAttribute('shape', this.shape)
    const mesh = new T.Mesh(this.geometry, this.material)
    mesh.frustumCulled = false
    this.scene = new T.Scene()
    this.scene.add(mesh)
    this.camera = new T.Camera()
  }

  clear() {
    this.count = 0
  }
  add({ at, colour, power, size, streak, star, sun }: Glare) {
    if (this.count >= MOST || power <= 0.002) return
    const i = this.count++
    this.at.setXYZ(i, at.x, at.y, at.z)
    this.tint.setXYZ(i, colour.r * power, colour.g * power, colour.b * power)
    this.shape.setXYZW(i, size, streak, star, sun ? 1 : 0)
  }

  setDepthTexture(depthTexture: T.Texture) {
    this.material.uniforms.depthBuffer.value = depthTexture
  }

  /** Added straight onto the frame, before it is bloomed and tone mapped. */
  render(renderer: T.WebGLRenderer, inputBuffer: T.WebGLRenderTarget) {
    if (!this.count) return
    for (const attribute of [this.at, this.tint, this.shape]) {
      attribute.clearUpdateRanges()
      attribute.addUpdateRange(0, this.count * attribute.itemSize)
      attribute.needsUpdate = true
    }
    this.geometry.instanceCount = this.count
    const u = this.material.uniforms,
      view = this.view
    u.viewing.value.copy(view.matrixWorldInverse)
    u.lens.value.copy(view.projectionMatrix)
    u.cameraNear.value = view.near
    u.cameraFar.value = view.far
    u.aspect.value = view.aspect
    renderer.setRenderTarget(this.renderToScreen ? null : inputBuffer)
    renderer.render(this.scene, this.camera)
  }

  dispose() {
    this.geometry.dispose()
    this.material.dispose()
  }
}
