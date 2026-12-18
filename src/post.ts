// The post-processing chain: the scene drawn in linear light with MSAA, ambient occlusion,
// motion blur, glare, then bloom, tone mapping, colour grade and vignette in one pass, and
// SMAA on High. See Docs/Features/post/.
import * as T from 'three'
import {
  BlendFunction,
  EdgeDetectionMode,
  EffectComposer,
  EffectPass,
  SMAAEffect,
  SMAAPreset,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from 'postprocessing'
import { N8AOPostPass } from 'n8ao'
import { HAZE_CURVE, agxInverse, displayReferred } from './agx'
import { GlowEffect } from './bloom'
import { GradeEffect } from './grade'
import { GlarePass, type Glare } from './glare'
import { MotionBlurPass, markTrain } from './motionblur'
import { ScenePass } from './scenepass'
import { bend } from './guideway'
import { stations } from './sim'

export type BlurSetting = 'off' | 'low' | 'high'
const BLUR_KEY = 'dhaka-metro.blur'
/** Shutter in seconds, extra smear at the screen's edges, and the longest smear allowed. */
const blurs = {
  off: { shutter: 0, radial: 0, longest: 0 },
  low: { shutter: 1 / 34, radial: 0.028, longest: 0.065 },
  high: { shutter: 1 / 18, radial: 0.052, longest: 0.11 },
}

type Level = {
  samples: number
  ao: null | { half: boolean; samples: number; denoise: number }
  blurSamples: number
  bloomLevels: number
  smaa: boolean
}
const balanced: Level = {
  samples: 4,
  ao: { half: true, samples: 16, denoise: 8 },
  blurSamples: 12,
  bloomLevels: 7,
  smaa: false,
}
const levels: Record<string, Level> = {
  Low: { samples: 2, ao: null, blurSamples: 8, bloomLevels: 5, smaa: false },
  Balanced: balanced,
  Auto: balanced,
  High: { samples: 4, ao: { half: false, samples: 16, denoise: 8 }, blurSamples: 20, bloomLevels: 8, smaa: true },
}

/** What the clock says, as far as this chain needs it. */
export type PostLight = {
  elevation: number
  sun: T.Vector3
  sunColour: T.Color
  fog: T.Color
  density: number
  exposure: number
  panorama: number
  lamps: number
}

/** How the camera is moving this frame. */
export type PostView = {
  /** The camera rides the train, rather than flying free. */
  riding: boolean
  /** It sits inside the train, so nothing can come between it and the train. */
  inside: boolean
  /** Speed of the train in km/h, and the way it travels in render space. */
  speed: number
  forward: T.Vector3
  /** Chainage of the train and where render space sits, for the station lamps. */
  position: number
  origin: T.Vector3
  fogDensity: number
}

const lerp = T.MathUtils.lerp
const smooth = (x: number, a: number, b: number) => T.MathUtils.smoothstep(x, a, b)
/** Elevation of the sun as it was photographed into the panorama. */
const PHOTOGRAPHED = T.MathUtils.degToRad(48)

export function createPost(renderer: T.WebGLRenderer, scene: T.Scene, camera: T.PerspectiveCamera) {
  // The chain tone maps once, at its end.
  renderer.toneMapping = T.NoToneMapping
  let composer: EffectComposer
  let ao: N8AOPostPass | undefined
  let world: ScenePass, blur: MotionBlurPass, glare: GlarePass
  let glow: GlowEffect, grade: GradeEffect
  let level = balanced,
    quality = 'Auto'
  let light: PostLight | undefined

  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let chosen: BlurSetting | undefined
  try {
    const saved = localStorage.getItem(BLUR_KEY)
    if (saved === 'off' || saved === 'low' || saved === 'high') chosen = saved
  } catch {}
  const blurSetting = (): BlurSetting => chosen ?? (reduced.matches || quality === 'Low' ? 'off' : 'low')

  function build() {
    composer?.dispose()
    composer = new EffectComposer(renderer, { frameBufferType: T.HalfFloatType })
    world = new ScenePass(scene, camera, level.samples)
    composer.addPass(world)
    ao = undefined
    if (level.ao) {
      ao = new N8AOPostPass(scene, camera, 1, 1)
      // Its own handling of glass redraws the scene twice more; the glazing writes no depth,
      // so it can simply be left out.
      ao.autoDetectTransparency = false
      const c = ao.configuration
      c.transparencyAware = false
      c.gammaCorrection = false
      c.halfRes = level.ao.half
      c.aoSamples = level.ao.samples
      c.denoiseSamples = level.ao.denoise
      c.denoiseRadius = 8
      c.color = new T.Color(0x0b0d14)
      composer.addPass(ao)
      fadeOnBright(ao)
    }
    blur = new MotionBlurPass(level.blurSamples)
    composer.addPass(blur)
    glare = new GlarePass(camera)
    composer.addPass(glare)
    glow = new GlowEffect(level.bloomLevels)
    grade = new GradeEffect()
    const effects = new EffectPass(
      camera,
      glow,
      new ToneMappingEffect({ mode: ToneMappingMode.AGX }),
      grade,
      new VignetteEffect({ offset: 0.32, darkness: 0.38 }),
    )
    // Dithering belongs to whichever pass writes the screen.
    effects.dithering = !level.smaa
    composer.addPass(effects)
    if (level.smaa) {
      const smaa = new SMAAEffect({ preset: SMAAPreset.HIGH, edgeDetectionMode: EdgeDetectionMode.COLOR })
      smaa.blendMode.blendFunction = BlendFunction.SRC
      smaa.edgeDetectionMaterial.edgeDetectionThreshold = 0.04
      const last = new EffectPass(camera, smaa)
      last.dithering = true
      composer.addPass(last)
    }
    renderer.autoClear = true
    applyLight()
  }

  /**
   * Occlusion darkens the light that reaches a surface from all round, so it has no place
   * on lamps, lit windows or walls in full sun. Fades it out as the pixel gets brighter.
   */
  function fadeOnBright(pass: N8AOPostPass) {
    const quad = (pass as unknown as { effectCompositerQuad: { material: T.ShaderMaterial } }).effectCompositerQuad
    const material = quad.material
    const source = material.fragmentShader
    material.fragmentShader = source
      .replace('uniform float fogFar;', 'uniform float fogFar;\nuniform float brightFrom;')
      .replace(
        'finalAo = mix(finalAo, 1.0, fogFactor);',
        `finalAo = mix(finalAo, 1.0, fogFactor);
        finalAo = mix(finalAo, 1.0, 0.85 * smoothstep(brightFrom, brightFrom * 3.5,
          dot(sceneTexel.rgb, vec3(0.2126, 0.7152, 0.0722))));`,
      )
    if (material.fragmentShader === source) console.warn('Ambient occlusion keeps its full strength on lit surfaces')
    material.uniforms.brightFrom = { value: 0.4 }
    material.needsUpdate = true
  }

  // Lamps, lit strips and headlights, with how far past white they go by day and by night.
  const lamps = new Map<T.MeshBasicMaterial, { base: T.Color; day: number; night: number }>()
  function lamp(material: T.MeshBasicMaterial, day: number, night: number) {
    if (!lamps.has(material)) lamps.set(material, { base: material.color.clone(), day, night })
    if (light) applyLamps()
  }
  function applyLamps() {
    for (const [material, { base, day, night }] of lamps)
      material.color.copy(base).multiplyScalar(lerp(day, night, light!.lamps))
  }

  const warm = new T.Color().setRGB(2.4, 1.7, 0.85),
    red = new T.Color().setRGB(1.8, 1.8, 1.8)
  /**
   * Readies a train for the chain: its lamps go brighter than white, its screens keep their
   * colours, and, for the train that is driven, its solid parts are marked as sharp.
   * `shared` is a material the world uses too, which therefore must not be marked itself.
   */
  function dressTrain(root: T.Object3D, own: boolean, shared?: T.Material) {
    let apart: T.Material | undefined
    root.traverse((o) => {
      // The halos were painted to be laid over the finished picture; added in linear light
      // before tone mapping they need more, and more warmth, to look the same.
      if (o instanceof T.Sprite && !o.material.userData.brightened) {
        o.material.userData.brightened = true
        o.material.color.multiply(o.material.color.g < 0.5 ? red : warm)
      }
      const mesh = o as T.Mesh
      if (!mesh.isMesh || Array.isArray(mesh.material)) return
      const material = mesh.material as T.MeshBasicMaterial
      if (material.type === 'MeshBasicMaterial' && !material.toneMapped) {
        // Screens, lit strips and buttons keep the colours they were given; the lit strips
        // come out past white that way, and so bloom. Headlamps go far past it.
        if (material.userData.glow) lamp(material, 2.5, 7)
        else displayReferred(material, material.map ? 2.2 : 9)
      }
      if (!own || material.transparent) return
      if (mesh.material === shared) {
        if (!apart) {
          apart = shared.clone()
          apart.onBeforeCompile = shared.onBeforeCompile
          apart.customProgramCacheKey = shared.customProgramCacheKey
        }
        mesh.material = apart
      }
      markTrain(mesh.material as T.Material)
    })
  }

  /**
   * A see-through layer of haze is now mixed in linear light too, which makes it far
   * thicker than it was drawn to be. The same curve as for the fog undoes that.
   */
  function veil(material: T.MeshBasicMaterial) {
    material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <alphamap_fragment>',
        `#include <alphamap_fragment>\n  diffuseColor.a = pow(diffuseColor.a, ${HAZE_CURVE.toFixed(2)});`,
      )
    }
    material.customProgramCacheKey = () => 'veil'
  }

  const fog = new T.Color()
  /** Hands the fog colour, which the materials mix before tone mapping, its value there. */
  function applyLight() {
    if (!light || !glow) return
    const s = light
    const night = s.lamps
    const material = glow.material.uniforms
    material.threshold.value = lerp(1.05, 2.3, night)
    material.knee.value = lerp(0.4, 0.6, night)
    material.sky.value = lerp(0.22, 0.5, night)
    glow.intensity = lerp(0.3, 0.55, night)
    grade.setSun(s.elevation)
    applyLamps()
    if (ao) {
      const quad = (ao as unknown as { effectCompositerQuad: { material: T.ShaderMaterial } }).effectCompositerQuad
      if (quad.material.uniforms.brightFrom) quad.material.uniforms.brightFrom.value = lerp(0.45, 0.25, night)
    }
  }
  /** Call after the clock has set the fog's colour, with that colour as it should show. */
  function setLight(s: PostLight) {
    light = s
    applyLight()
    return agxInverse(s.fog, s.exposure, fog)
  }

  // ------------------------------------------------------------------- glare
  const at = new T.Vector3(),
    forward = new T.Vector3(),
    toEye = new T.Vector3(),
    colour = new T.Color(),
    tail = new T.Color(1, 0.04, 0.03),
    headlight = new T.Color(1, 0.78, 0.46),
    tube = new T.Color(1, 0.93, 0.8)

  /** How much of a lamp's light gets through the fog. */
  const through = (distance: number, density: number) => Math.exp(-((density * distance) ** 2) * 0.6)

  function sunGlare() {
    const s = light!
    // By day the sun that shows is the photographed one, higher than the clock's.
    const photo = smooth(s.panorama, 0.45, 0.9)
    const azimuth = Math.atan2(s.sun.z, s.sun.x),
      elevation = lerp(Math.asin(T.MathUtils.clamp(s.sun.y, -1, 1)), PHOTOGRAPHED, photo)
    at.set(Math.cos(azimuth) * Math.cos(elevation), Math.sin(elevation), Math.sin(azimuth) * Math.cos(elevation))
    at.multiplyScalar(camera.far * 0.9).add(camera.position)
    const up = smooth(s.elevation, -1.5, 2.5),
      low = 1 - smooth(s.elevation, 4, 28)
    colour.copy(s.sunColour)
    glare.add({
      at,
      colour,
      // Far past white: it has to stand out from the sky around it after tone mapping.
      power: up * lerp(5, 8, low),
      size: lerp(0.3, 0.42, low),
      streak: 0.04 + 0.12 * low,
      star: 0.2 + 0.24 * low,
      sun: true,
    })
  }

  /** The trains' head and tail lamps, found by the halo sprites in front of them. */
  function trainGlare(halos: { sprite: T.Sprite }[], view: PostView) {
    const night = light!.lamps
    for (const { sprite } of halos) {
      let shown = true
      for (let o: T.Object3D | null = sprite; o; o = o.parent) shown &&= o.visible
      if (!shown) continue
      const car = sprite.parent
      if (!car) continue
      sprite.updateWorldMatrix(true, false)
      at.setFromMatrixPosition(sprite.matrixWorld)
      toEye.subVectors(camera.position, at)
      const distance = toEye.length()
      const material = sprite.material
      const red = material.color.g < 0.5
      // The front of a train points along its car's -Z, and its tail lamps the other way.
      forward.setFromMatrixColumn(car.matrixWorld, 2).multiplyScalar(red ? 1 : -1).normalize()
      const facing = smooth(toEye.dot(forward) / distance, 0.15, 0.92)
      if (!facing) continue
      // The main lamps have the larger halo of each pair.
      const main = sprite.scale.x > (red ? 0.35 : 0.8)
      const power = facing * through(distance, view.fogDensity) * lerp(0.14, red ? 0.5 : 1.3, night) * (main ? 1 : 0.55)
      glare.add({
        at,
        colour: red ? tail : headlight,
        power,
        size: T.MathUtils.clamp(2.6 / distance, 0.045, 0.14) * (red ? 0.65 : 1),
        streak: red || !main ? 0 : 0.34,
        star: red ? 0.1 : 0.32,
      })
    }
  }

  // Where the fittings hang along the platforms of the two nearest stations.
  let hung = '',
    fittings: { x: number; z: number }[] = []
  function hang(position: number) {
    const near = stations
      .map((s, i) => ({ i, gap: Math.abs(position - s.at + 60) }))
      .sort((a, b) => a.gap - b.gap)
      .slice(0, 2)
    const key = near.map((n) => n.i).join()
    if (key === hung) return
    hung = key
    fittings = near.flatMap(({ i }) => {
      const z = 60 - stations[i].at
      return [-1, 1].flatMap((side) =>
        [-1, 1].flatMap((row) =>
          Array.from({ length: 14 }, (_, k) => {
            const p = bend(2.15 + side * 6.94 + row * 1.48, z - 67 + k * 10)
            return { x: p.x, z: p.z }
          }),
        ),
      )
    })
  }
  function stationGlare(view: PostView) {
    const night = light!.lamps
    if (night < 0.05) return
    hang(view.position)
    for (const f of fittings) {
      at.set(f.x - view.origin.x, 5.3, f.z - view.origin.z)
      const distance = at.distanceTo(camera.position)
      if (distance > 260) continue
      glare.add({
        at,
        colour: tube,
        power: night * 0.4 * through(distance, view.fogDensity) * (1 - smooth(distance, 180, 260)),
        size: T.MathUtils.clamp(0.9 / distance, 0.014, 0.05),
        streak: 0.12,
        star: 0.2,
      })
    }
  }

  /** Other lamps that glare, asked every frame to add their own. */
  type Emitter = (add: (g: Glare) => void, view: PostView, camera: T.PerspectiveCamera) => void
  const emitters: Emitter[] = []
  const addGlare = (g: Glare) => glare.add(g)

  // ------------------------------------------------------------------- frame
  const travel = new T.Vector3(),
    turned = new T.Matrix3()

  function moveBlur(view: PostView) {
    const { shutter, radial, longest } = blurs[blurSetting()]
    // Nothing at a walking pace, then more than in proportion to the speed.
    const pace = smooth(view.speed, 6, 70)
    blur.enabled = view.riding && shutter > 0 && pace > 0
    if (!blur.enabled) return
    const u = blur.material.uniforms
    travel.copy(view.forward).multiplyScalar((view.speed / 3.6) * shutter * pace)
    travel.applyMatrix3(turned.setFromMatrix4(camera.matrixWorldInverse))
    u.travel.value.copy(travel)
    u.radial.value = radial * pace * pace
    u.longest.value = longest
    u.aspect.value = camera.aspect
    u.projection.value.copy(camera.projectionMatrix)
    u.unprojection.value.copy(camera.projectionMatrixInverse)
  }

  function render(dt: number, view: PostView, halos: { sprite: T.Sprite }[]) {
    camera.updateMatrixWorld()
    if (ao) {
      const c = ao.configuration
      const radius = view.inside ? 0.7 : 2.4
      if (c.aoRadius !== radius) {
        c.aoRadius = radius
        c.distanceFalloff = view.inside ? 0.5 : 1.6
        c.intensity = view.inside ? 2.2 : 2.6
      }
    }
    moveBlur(view)
    const prefilter = glow.material.uniforms
    prefilter.depthBuffer.value = (composer as unknown as { stableDepthTexture: T.Texture }).stableDepthTexture
    prefilter.cameraNear.value = camera.near
    prefilter.cameraFar.value = camera.far
    prefilter.fogDensity.value = view.fogDensity
    prefilter.exposure.value = renderer.toneMappingExposure
    glare.clear()
    if (light) {
      sunGlare()
      trainGlare(halos, view)
      stationGlare(view)
      for (const emit of emitters) emit(addGlare, view, camera)
    }
    renderer.autoClear = false
    composer.render(dt)
    renderer.autoClear = true
  }

  const size = new T.Vector2()
  /** Call after the renderer has been given a new size or pixel ratio. */
  function setSize() {
    renderer.getSize(size)
    composer.setSize(size.x, size.y)
  }

  function setQuality(q: string) {
    quality = q
    const next = levels[q] ?? balanced
    if (next === level) return
    level = next
    build()
  }

  /** Builds shaders for the buffer the scene is drawn into, not for the screen. */
  function compile<R>(work: () => R) {
    const target = renderer.getRenderTarget()
    renderer.setRenderTarget(world.target)
    try {
      return work()
    } finally {
      renderer.setRenderTarget(target)
    }
  }

  build()
  return {
    render,
    setSize,
    setQuality,
    setLight,
    compile,
    dressTrain,
    lamp,
    veil,
    emitter: (emit: Emitter) => void emitters.push(emit),
    get blur() {
      return blurSetting()
    },
    set blur(value: BlurSetting) {
      chosen = value
      try {
        localStorage.setItem(BLUR_KEY, value)
      } catch {}
    },
  }
}
export type Post = ReturnType<typeof createPost>
export type { Glare }
