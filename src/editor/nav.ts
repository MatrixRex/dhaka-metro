import { GROUND } from '../city'
import { landmarkSites } from '../landmarks.data'
import { line6 } from '../route'
import { stations } from '../sim'
import { reloadShaderScope } from './shader-hot'
import { getConfig, resetConfig, saveConfig, updateConfig } from './store'
import type { NavBookmark } from './types'

export type { NavBookmark }

export type DevWorld = {
  flying: boolean
  toggleFly: (s: any) => void
  focus: (chainage: number | null) => void
  fly: {
    position: { x: number; y: number; z: number; set: (x: number, y: number, z: number) => void }
    rotation: { x: number; y: number; z: number; set: (x: number, y: number, z: number) => void }
    chainage: number
  }
  setTime: (hour?: number, speed?: number) => void
  clock: { hour: number; speed: number; frozen: boolean }
  setLodDebug?: (on: boolean) => void
  lodDebug?: boolean
  setHorizonEnabled?: (on: boolean) => void
  horizonEnabled?: boolean
  setHorizonScale?: (scale: number | undefined) => void
  setHorizonMode?: (mode: 'off' | 'ray35' | 'ray50' | 'ray100') => void
  setQuality?: (q: string) => void
  stats?: () => string
  profile?: (s: any) => unknown
  lodDebugStats?: () => {
    quality: string
    buildings: { near: number; mid: number; far: number }
    trees: { near: number; mid: number; far: number }
    vehicles: { near: number; mid: number; far: number }
    roads: { near: number; mid: number; far: number }
    viaduct: { near: number; mid: number; far: number }
    stations: { near: number; mid: number }
  }
}

export interface DevPose {
  x: number
  y: number
  z: number
  yaw: number
  pitch: number
  chainage: number
  hour?: number
  speed?: number
  flying?: boolean
}

export interface DevApi {
  bookmarks: NavBookmark[]
  teleport: (idOrBookmark: string | NavBookmark) => boolean
  teleportChainage: (chainage: number) => void
  setHour: (hour: number, speed?: number) => void
  getPose: () => DevPose
  setPose: (pose: Partial<DevPose> & Pick<DevPose, 'x' | 'y' | 'z'>) => void
  getConfig: typeof getConfig
  updateConfig: typeof updateConfig
  resetConfig: typeof resetConfig
  saveConfig: typeof saveConfig
  reloadShader: typeof reloadShaderScope
  setHorizonEnabled: (on: boolean) => void
  setHorizonScale: (scale: number | undefined) => void
  setHorizonMode: (mode: 'off' | 'ray35' | 'ray50' | 'ray100') => void
  setQuality: (q: string) => void
  stats: () => string
  profile: () => unknown
}

const POSE_KEY = 'dhaka-dev.pose'

// Matches camera framing in tools/glass-preview/game.mjs.
const LANDMARK_FRAMING: Record<string, { back: number; up: number; pitch: number }> = {
  conference: { back: 110, up: 16, pitch: 0 },
  museum: { back: 55, up: 8, pitch: 0 },
  sonargaon: { back: 85, up: 18, pitch: 0.05 },
}

const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

const stationBookmarks: NavBookmark[] = stations.map((st, i) => {
  const f = line6.frame(st.at)
  return {
    id: `station-${i}`,
    label: st.en,
    group: 'station',
    x: f.x - f.dirX * 55,
    y: 14,
    z: f.z - f.dirZ * 55,
    yaw: f.heading,
    pitch: -0.1,
    chainage: st.at,
  }
})

const landmarkBookmarks: NavBookmark[] = landmarkSites.map((site) => {
  const framing = LANDMARK_FRAMING[site.kind] ?? {
    back: Math.max(60, Math.max(site.w, site.d) * 1.4),
    up: Math.max(12, site.h * 0.45),
    pitch: -0.05,
  }
  return {
    id: `landmark-${site.kind}`,
    label: titleCase(site.kind),
    group: 'landmark',
    x: site.x + Math.sin(site.yaw) * framing.back,
    y: GROUND + framing.up,
    z: site.z + Math.cos(site.yaw) * framing.back,
    yaw: site.yaw,
    pitch: framing.pitch,
    chainage: site.s,
  }
})

export const BOOKMARKS: NavBookmark[] = [...stationBookmarks, ...landmarkBookmarks]

function savePose(pose: DevPose): void {
  try {
    sessionStorage.setItem(POSE_KEY, JSON.stringify(pose))
  } catch {
    // Ignore storage errors (private mode / quota).
  }
}

export function teleport(world: DevWorld, sim: any, bookmark: NavBookmark): void {
  if (!world.flying) world.toggleFly(sim)
  world.fly.position.set(bookmark.x, bookmark.y, bookmark.z)
  world.fly.rotation.set(bookmark.pitch, bookmark.yaw, 0)
  world.focus(bookmark.chainage)
  if (bookmark.hour !== undefined) world.setTime(bookmark.hour, 0)
  savePose({
    x: bookmark.x,
    y: bookmark.y,
    z: bookmark.z,
    yaw: bookmark.yaw,
    pitch: bookmark.pitch,
    chainage: bookmark.chainage,
    hour: bookmark.hour ?? world.clock.hour,
    speed: bookmark.hour !== undefined ? 0 : world.clock.speed,
    flying: world.flying,
  })
}

export function teleportChainage(world: DevWorld, sim: any, chainage: number): void {
  const f = line6.frame(chainage)
  teleport(world, sim, {
    id: `chainage-${Math.round(chainage)}`,
    label: `${(chainage / 1000).toFixed(2)} km`,
    group: 'preset',
    x: f.x - f.dirX * 30,
    y: 16,
    z: f.z - f.dirZ * 30,
    yaw: f.heading,
    pitch: -0.1,
    chainage,
  })
}

export function installDevGlobal(world: DevWorld, sim: any): void {
  const api: DevApi = {
    bookmarks: BOOKMARKS,
    teleport(idOrBookmark) {
      const target =
        typeof idOrBookmark === 'string'
          ? BOOKMARKS.find((b) => b.id === idOrBookmark)
          : idOrBookmark
      if (!target) {
        console.warn(`[dev] Unknown bookmark: ${String(idOrBookmark)}`)
        return false
      }
      teleport(world, sim, target)
      return true
    },
    teleportChainage(chainage) {
      teleportChainage(world, sim, chainage)
    },
    setHour(hour, speed = 0) {
      world.setTime(hour, speed)
    },
    getPose() {
      return {
        x: world.fly.position.x,
        y: world.fly.position.y,
        z: world.fly.position.z,
        yaw: world.fly.rotation.y,
        pitch: world.fly.rotation.x,
        chainage: world.fly.chainage,
        hour: world.clock.hour,
        speed: world.clock.speed,
        flying: world.flying,
      }
    },
    setPose(pose) {
      if (!world.flying) world.toggleFly(sim)
      const yaw = pose.yaw ?? world.fly.rotation.y
      const pitch = pose.pitch ?? world.fly.rotation.x
      const chainage = pose.chainage ?? world.fly.chainage
      world.fly.position.set(pose.x, pose.y, pose.z)
      world.fly.rotation.set(pitch, yaw, 0)
      if (pose.chainage !== undefined) world.focus(pose.chainage)
      if (pose.hour !== undefined) world.setTime(pose.hour, pose.speed ?? 0)
      savePose({
        x: pose.x,
        y: pose.y,
        z: pose.z,
        yaw,
        pitch,
        chainage,
        hour: pose.hour ?? world.clock.hour,
        speed: pose.hour !== undefined ? (pose.speed ?? 0) : world.clock.speed,
        flying: world.flying,
      })
    },
    getConfig,
    updateConfig,
    resetConfig,
    saveConfig,
    reloadShader: reloadShaderScope,
    setHorizonEnabled: (on) => world.setHorizonEnabled?.(on),
    setHorizonScale: (scale) => world.setHorizonScale?.(scale),
    setHorizonMode: (mode) => world.setHorizonMode?.(mode),
    setQuality: (q) => world.setQuality?.(q),
    stats: () => world.stats?.() ?? '',
    profile: () => world.profile?.(sim) ?? null,
  }
  ;(window as Window & { __dev?: DevApi }).__dev = api
}
