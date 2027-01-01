// Cascaded sun (and moon) shadows. The sun is directional light 0 and takes its shadow from
// the finest of several maps that holds a point; further lights at zero intensity exist only
// to own those maps, so three.js draws them and provides their matrices and biases.
// See Docs/Features/shadows/NOTES.md.
import * as T from 'three'

export type ShadowLevel = {
  /** Map size in texels of each cascade, finest first. */
  sizes: number[]
  /** View distance in metres at which each cascade ends. */
  splits: number[]
  /** Frames between redraws of each cascade. */
  every: number[]
}

const balanced: ShadowLevel = { sizes: [2048, 1536, 1024], splits: [14, 55, 180], every: [1, 3, 8] }

export const shadowLevels: Record<string, ShadowLevel> = {
  Low: { sizes: [1024, 1024], splits: [18, 85], every: [1, 8] },
  low: { sizes: [1024, 1024], splits: [18, 85], every: [1, 8] },
  medium: balanced,
  Balanced: balanced,
  Auto: balanced,
  High: { sizes: [2048, 2048, 2048], splits: [14, 65, 300], every: [1, 2, 6] },
  high: { sizes: [2048, 2048, 2048], splits: [14, 65, 300], every: [1, 2, 6] },
}
const MOST = Math.max(...Object.values(shadowLevels).map((l) => l.sizes.length))

// ---------------------------------------------------------------------------------------
// Shader chunks. Patched once, before any material is compiled. A scene with a single
// shadow-casting directional light (the tree impostor bake) compiles as it always did.

function patchChunk(name: keyof typeof T.ShaderChunk, find: string | RegExp, put: (found: string) => string) {
  const before = T.ShaderChunk[name]
  const after = before.replace(find, put)
  if (after === before) throw new Error('Shadow patch did not match the ' + name + ' shader chunk')
  T.ShaderChunk[name] = after
}

patchChunk(
  'shadowmap_pars_fragment',
  /$/,
  () => `
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 1

	// How much of the sun reaches this point. Cascades are tried finest first, and each
	// hands over to the next across the outer part of its map.
	float getSunShadow() {

		float shadow = 0.0, rest = 1.0, weight, end = 0.0;
		vec3 at;
		vec2 off;
		DirectionalLightShadow cascade;

		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_DIR_LIGHT_SHADOWS; i ++ ) {

			cascade = directionalLightShadows[ i ];
			if ( cascade.shadowIntensity >= 0.0 ) {
				#if ( UNROLLED_LOOP_INDEX > 0 )
				end = max( end, cascade.shadowIntensity );
				#endif
				at = vDirectionalShadowCoord[ i ].xyz / vDirectionalShadowCoord[ i ].w;
				off = abs( at.xy - 0.5 ) * 2.0;
				weight = at.z <= 1.0 ? rest * ( 1.0 - smoothstep( 0.84, 0.98, max( off.x, off.y ) ) ) : 0.0;
				if ( weight > 0.0 ) {
					shadow += weight * getShadow( directionalShadowMap[ i ], cascade.shadowMapSize, 1.0, cascade.shadowBias, cascade.shadowRadius, vDirectionalShadowCoord[ i ] );
					rest -= weight;
				}
			}

		}
		#pragma unroll_loop_end

		// Shadows end at the furthest active cascade's view distance.
		if ( end <= 0.0 ) return 1.0;
		return mix( shadow + rest, 1.0, smoothstep( 0.82 * end, end, 1.0 / gl_FragCoord.w ) );

	}

#endif
`,
)

patchChunk(
  'lights_fragment_begin',
  /#if defined\( USE_SHADOWMAP \) && \( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS \)\s*directionalLightShadow = [\s\S]*?RE_Direct\([^;]*;/,
  (found) => {
    const [own, light] = found.split(/(?=RE_Direct\()/)
    const lines = own.trim().split('\n')
    // Keep three's own lines for a single light; swap the lookup when there are cascades.
    const lookup = lines.findIndex((l) => l.includes('getShadow('))
    lines.splice(
      lookup,
      1,
      '#if NUM_DIR_LIGHT_SHADOWS > 1',
      '		if ( directLight.visible && receiveShadow ) directLight.color *= getSunShadow();',
      '		#else',
      lines[lookup],
      '		#endif',
    )
    return `#if NUM_DIR_LIGHT_SHADOWS > 1 && UNROLLED_LOOP_INDEX > 0 && UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS
		// A further cascade of the sun: it lights nothing, the first light samples its map.
		#else
		${lines.join('\n')}

		${light}
		#endif`
  },
)

patchChunk(
  'shadowmask_pars_fragment',
  '#if NUM_DIR_LIGHT_SHADOWS > 0',
  () => `#if NUM_DIR_LIGHT_SHADOWS > 1

	if ( receiveShadow ) shadow *= getSunShadow();

	#elif NUM_DIR_LIGHT_SHADOWS > 0`,
)

// ---------------------------------------------------------------------------------------

/**
 * A shadow map made the way three.js makes them, and cleared to lit: the reflection probes can
 * draw before the first shadow pass, and a comparing sampler must not find nothing there.
 */
export function emptyMap(renderer: T.WebGLRenderer, size: number) {
  const map = new T.WebGLRenderTarget(size, size)
  map.depthTexture = new T.DepthTexture(size, size, T.UnsignedIntType)
  map.depthTexture.format = T.DepthFormat
  map.depthTexture.compareFunction = T.LessEqualCompare
  map.depthTexture.minFilter = map.depthTexture.magFilter = T.LinearFilter
  const target = renderer.getRenderTarget()
  renderer.setRenderTarget(map)
  renderer.clear()
  renderer.setRenderTarget(target)
  return map
}

/** Lower than this the shadows run too long for the maps to hold. */
const LOWEST = T.MathUtils.degToRad(8)
const NOTICED = Math.cos(T.MathUtils.degToRad(0.2))
/** Sun height the biases are tuned for; a lower sun grazes what it lights. */
const USUAL = Math.sin(T.MathUtils.degToRad(38))
/** Softness of a shadow edge on the ground, in metres. */
const SOFT = 0.045

export function createShadows(renderer: T.WebGLRenderer, scene: T.Scene, sun: T.DirectionalLight) {
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  const lights = [sun]
  for (let i = 1; i < MOST; i++) {
    const helper = new T.DirectionalLight(0x000000, 0)
    helper.name = 'Sun cascade ' + i
    // The reflection probes look through layer 7 and must count the same lights.
    helper.layers.enable(7)
    lights.push(helper)
    scene.add(helper, helper.target)
  }
  for (const light of lights) {
    light.castShadow = true
    light.shadow.autoUpdate = false
  }
  const state = lights.map(() => ({ at: new T.Vector3(Infinity, 0, 0), radius: 0 }))

  let level = balanced,
    qualityName = 'Balanced',
    frame = 0,
    stale = true
  const toSun = new T.Vector3(0, 1, 0),
    across = new T.Vector3(),
    along = new T.Vector3(),
    wanted = new T.Vector3()
  const was = new T.Vector3(NaN, 0, 0),
    forward = new T.Vector3(),
    centre = new T.Vector3()

  function setQuality(quality: string) {
    qualityName = quality
    level = shadowLevels[quality] ?? balanced
    // Keep all cascade lights visible so NUM_DIR_LIGHT_SHADOWS never changes (avoids shader recompiles).
    lights.forEach((light, i) => {
      light.visible = true
      const active = i < level.sizes.length
      const size = active ? level.sizes[i] : 16
      const shadow = light.shadow
      if (!active) {
        shadow.intensity = -1
        shadow.needsUpdate = false
      } else if (shadow.intensity < 0) {
        shadow.intensity = i ? level.splits[level.splits.length - 1] : 1
      }
      if (shadow.mapSize.x === size) return
      shadow.map?.depthTexture?.dispose()
      shadow.map?.dispose()
      shadow.map = null
      shadow.mapSize.setScalar(size)
      shadow.map = emptyMap(renderer, size)
    })
    stale = true
  }

  /** Points the cascades at the sun or moon, ignoring movements too small to see. */
  function aim(direction: T.Vector3) {
    wanted.copy(direction)
    const elevation = Math.max(LOWEST, Math.asin(wanted.y)),
      flat = Math.hypot(wanted.x, wanted.z) || 1
    wanted.x *= Math.cos(elevation) / flat
    wanted.z *= Math.cos(elevation) / flat
    wanted.y = Math.sin(elevation)
    if (!stale && toSun.dot(wanted) > NOTICED) return
    toSun.copy(wanted)
    across.set(0, 1, 0).cross(toSun).normalize()
    along.copy(toSun).cross(across)
    // The first light also does the lighting, which needs the direction before any update.
    for (const light of lights) light.position.copy(light.target.position).addScaledVector(toSun, 100)
    stale = true
  }

  /**
   * Fits each cascade due for a redraw to its slice of what the camera sees. `origin` is
   * where render space sits in the surveyed world; `still` redraws everything.
   */
  function update(camera: T.PerspectiveCamera, origin: T.Vector3, still = false) {
    frame++
    const force = stale || still || !origin.equals(was)
    stale = false
    was.copy(origin)
    forward.set(0, 0, -1).applyQuaternion(camera.quaternion)
    // Half the diagonal of the view, per metre of depth.
    const spread = (Math.tan(T.MathUtils.degToRad(camera.fov) / 2) / camera.zoom) * Math.hypot(1, camera.aspect)
    const slack = T.MathUtils.clamp(USUAL / toSun.y, 1, 2.5)
    const end = level.splits[level.splits.length - 1]
    const maxPerFrame = qualityName === 'Low' || qualityName === 'low' ? 1 : level.sizes.length
    let redrawn = 0
    level.sizes.forEach((size, i) => {
      const light = lights[i],
        shadow = light.shadow,
        last = state[i]
      // A sphere round the slice keeps the same size however the camera turns.
      const near = i ? level.splits[i - 1] : camera.near,
        far = level.splits[i],
        depth = Math.min(far, ((near + far) / 2) * (1 + spread * spread)),
        radius = Math.ceil(Math.hypot(far - depth, far * spread) * 4) / 4
      centre.copy(camera.position).addScaledVector(forward, depth).add(origin)
      // Cascade 0 (train + near platform) tracks smoothly; outer environment cascades step less often with wider slack.
      const moveThreshold = i === 0 ? 0.015 : 0.08
      const moved = radius !== last.radius || centre.distanceTo(last.at) > moveThreshold * radius
      const every = level.every[i]
      // Only redraw unchanged cascades when explicitly invalidated (keeps parked/slow cameras fast).
      const due = force || (moved && (frame + i) % every === 0)
      if (!due || (!force && redrawn >= maxPerFrame)) return
      redrawn++
      last.at.copy(centre)
      last.radius = radius
      // A map that lasts several frames has room for the camera to move meanwhile.
      const half = radius * (every > 1 ? 1.12 : 1.04),
        texel = (2 * half) / size
      // Moving by whole texels of the surveyed world stops edges crawling.
      for (const axis of [across, along, toSun]) {
        const offset = centre.dot(axis)
        centre.addScaledVector(axis, Math.round(offset / texel) * texel - offset)
      }
      centre.sub(origin)
      // Far enough back for the tall buildings, and on down to the street.
      const back = radius + Math.min(600, 100 / toSun.y),
        reach = back + radius + Math.min(250, 40 / toSun.y)
      light.target.position.copy(centre)
      light.position.copy(centre).addScaledVector(toSun, back)
      light.target.updateMatrixWorld()
      light.updateMatrixWorld()
      const view = shadow.camera
      view.left = view.bottom = -half
      view.right = view.top = half
      view.near = 1
      view.far = reach
      view.updateProjectionMatrix()
      // Instances sorted by distance stop drawing here (see casterCount).
      view.userData.texel = texel
      view.userData.reach = depth + radius + Math.min(60, 20 / toSun.y)
      const soft = T.MathUtils.clamp(SOFT / texel, 1.1, 2.4)
      shadow.radius = soft
      shadow.normalBias = slack * Math.max(0.014, texel * 1.25)
      shadow.bias = (-slack * (0.006 + texel * 0.35)) / (reach - view.near)
      // The first light's intensity stays 1, for scenes and shaders that have no cascades.
      shadow.intensity = i ? end : 1
      shadow.needsUpdate = true
    })
  }

  setQuality('Balanced')
  return {
    setQuality,
    aim,
    update,
    invalidate: () => void (stale = true),
    /** View distance at which shadows end. */
    get range() {
      return level.splits[level.splits.length - 1]
    },
    get quality() {
      return qualityName
    },
  }
}
