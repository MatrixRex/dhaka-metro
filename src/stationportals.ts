// Two-way station portal fog cards for manual occlusion culling:
// - Outside -> In (distant station): dark atmospheric card across both track-end openings
//   hides unseen interior detail (passengers, fittings, stairs/escalators) until close.
// - Inside -> Out (Low/iGPU): bright daylight-exposure card (dark haze at night) across
//   both track-end openings mimics eye adaptation and lets the game hide the outer city.
import * as T from 'three'
import { bend } from './guideway'
import { stations } from './sim'
import { DIMS_SIDE } from './stationgen/types'
import { dimsOf, halfOf } from './stationsite'

const FAR_FADE_START = 155
const FAR_FADE_END = 210
const INSIDE_PAD = 4

export interface PortalState {
  /** True when the camera is inside a station hall and inside-out exposure cards cover the exits. */
  hideOuterCity: boolean
  /** Station indices whose interiors can safely be hidden behind opaque outside-in cards. */
  hiddenInteriors: Set<number>
}

interface StationPortal {
  index: number
  at: number
  halfLen: number
  halfW: number
  height: number
  group: T.Group
  mats: T.MeshBasicMaterial[]
}

export function createStationPortals(worldRoot: T.Object3D) {
  const root = new T.Group()
  root.name = 'StationPortals'
  root.userData.noSpot = true
  worldRoot.add(root)

  const quad = new T.PlaneGeometry(1, 1)
  // Soft vertical alpha gradient so inside-out daylight wash blends into the sky without a hard cut.
  const gradCanvas = document.createElement('canvas')
  gradCanvas.width = 4
  gradCanvas.height = 128
  const gctx = gradCanvas.getContext('2d')!
  const grad = gctx.createLinearGradient(0, 0, 0, 128)
  // Three.js alphaMap reads RGB luminance (not canvas alpha): black = transparent, white = opaque.
  grad.addColorStop(0, '#000000')
  grad.addColorStop(0.32, '#8c8c8c')
  grad.addColorStop(0.7, '#f8f8f8')
  grad.addColorStop(1, '#ffffff')
  gctx.fillStyle = grad
  gctx.fillRect(0, 0, 4, 128)
  const insideAlphaMap = new T.CanvasTexture(gradCanvas)
  const portals: StationPortal[] = []
  const hiddenInteriors = new Set<number>()
  const colorDayOut = new T.Color(0x161b21)
  const colorDayIn = new T.Color(0xf4f7fb)
  const colorNight = new T.Color(0x0c1118)
  const tmpColor = new T.Color()

  for (let i = 0; i < stations.length; i++) {
    const st = stations[i]
    const dims = dimsOf(st)
    const halfLen = (dims.length ?? DIMS_SIDE.length) / 2
    const halfW = halfOf(st)
    // Stay strictly under the station eave so flat fog cards never poke out above curved roofs.
    const topY = Math.min(dims.yEave ?? 10, dims.yCrest ?? 10) - 0.5
    const botY = dims.yPlatform ?? 0
    const height = Math.max(4.5, topY - botY)
    const width = Math.max(10, halfW * 2 - 2.4)
    const centerY = botY + height * 0.5
    const zCentre = 60 - st.at

    const group = new T.Group()
    group.name = `portal-${i}`
    group.visible = false
    const mats: T.MeshBasicMaterial[] = []

    for (const dir of [-1, 1] as const) {
      const p = bend(2.15, zCentre + dir * (halfLen - 0.8))
      const mat = new T.MeshBasicMaterial({
        color: colorDayOut.clone(),
        transparent: true,
        opacity: 0,
        depthWrite: false,
        fog: true,
        side: T.DoubleSide,
      })
      const mesh = new T.Mesh(quad, mat)
      mesh.position.set(p.x, centerY, p.z)
      mesh.rotation.y = p.heading
      mesh.scale.set(width, height, 1)
      mesh.renderOrder = 25
      group.add(mesh)
      mats.push(mat)
    }

    root.add(group)
    portals.push({ index: i, at: st.at, halfLen, halfW, height, group, mats })
  }

  function update(
    eyeWorld: T.Vector3,
    chainage: number,
    lamps: number,
    enableInsideOut: boolean,
    enableOutsideIn: boolean,
  ): PortalState {
    hiddenInteriors.clear()
    let hideOuterCity = false

    // Compute camera offset relative to nearest station along the route.
    for (const sp of portals) {
      const dz = Math.abs(chainage - (sp.at - 60))
      if (dz > 550) {
        sp.group.visible = false
        continue
      }

      const zCentre = 60 - sp.at
      const c = bend(2.15, zCentre)
      const dx = eyeWorld.x - c.x
      const dzz = eyeWorld.z - c.z
      const dist = Math.hypot(dx, dzz)

      // Check if camera is physically inside the platform hall.
      const sin = Math.sin(c.heading)
      const cos = Math.cos(c.heading)
      const along = Math.abs(dx * sin + dzz * cos)
      const across = Math.abs(dx * cos - dzz * sin)
      const inside = along < sp.halfLen - INSIDE_PAD && across < sp.halfW - 0.8 && eyeWorld.y > -4 && eyeWorld.y < 14

      if (enableInsideOut && inside) {
        // Bright daylight wash from inside (emulates exposure adaptation), dark haze at night.
        tmpColor.copy(colorDayIn).lerp(colorNight, Math.min(1, lamps * 1.15))
        for (const m of sp.mats) {
          m.color.copy(tmpColor)
          if (m.alphaMap !== insideAlphaMap) {
            m.alphaMap = insideAlphaMap
            m.needsUpdate = true
          }
          m.opacity = 0.96
          m.fog = false
        }
        sp.group.visible = true
        hideOuterCity = true
        continue
      }

      if (enableOutsideIn && dist > FAR_FADE_START) {
        const t = T.MathUtils.clamp((dist - FAR_FADE_START) / (FAR_FADE_END - FAR_FADE_START), 0, 1)
        const opacity = t * t * (3 - 2 * t)
        tmpColor.copy(colorDayOut).lerp(colorNight, lamps * 0.65)
        for (const m of sp.mats) {
          m.color.copy(tmpColor)
          if (m.alphaMap !== null) {
            m.alphaMap = null
            m.needsUpdate = true
          }
          m.opacity = opacity
          m.fog = true
        }
        sp.group.visible = opacity > 0.02
        if (opacity >= 0.92) hiddenInteriors.add(sp.index)
        continue
      }

      sp.group.visible = false
    }

    return { hideOuterCity, hiddenInteriors }
  }

  function dispose() {
    quad.dispose()
    insideAlphaMap.dispose()
    for (const sp of portals) for (const m of sp.mats) m.dispose()
    root.removeFromParent()
  }

  return { update, dispose }
}
