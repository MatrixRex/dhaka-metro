import type { FolderApi, Pane } from 'tweakpane'
import type { createStudioStage } from '../stage'

export type CameraMode = 'orbit' | 'fly'

export interface CameraPreset {
  label: string
  eye: [number, number, number]
  target: [number, number, number]
  fov?: number
}

export interface CameraPose {
  eye: [number, number, number]
  target: [number, number, number]
  fov: number
  mode: CameraMode
}

export interface EnvTuning {
  cloudCover: number
  fogDensity: number
  dayFill: number
  daySun: number
}

export type AdapterGroup = 'Shaders' | 'World & Infra' | 'Assets' | 'Shopfronts' | 'Building kit' | 'Nature'

export interface MountedAdapter {
  presets?: CameraPreset[]
  update?: (dt: number, elapsed: number) => void
  stats?: () => string
  onHourChange?: (hour: number) => void
  /** Saves a file of the adapter's own on Ctrl+S; true when something was written. */
  save?: () => Promise<boolean>
  /** Where the camera starts, when the adapter knows better than the saved pose (a jump from another adapter). */
  pose?: CameraPose
  dispose: () => void
}

export type StudioStage = ReturnType<typeof createStudioStage>

export interface StudioAdapter {
  id: string
  label: string
  group: AdapterGroup
  summary: string
  cameraMode?: CameraMode
  hideGround?: boolean
  mount: (
    stage: StudioStage,
    panel: FolderApi,
    pane: Pane,
    savedPose?: CameraPose,
  ) => Promise<MountedAdapter> | MountedAdapter
}
