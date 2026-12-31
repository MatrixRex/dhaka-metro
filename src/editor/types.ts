export type ConfigName =
  | 'glass'
  | 'water'
  | 'terrain'
  | 'architecture'
  | 'bevel'
  | 'env'
  | 'reflections'
  | 'lodClasses'
  | 'lodQuality'
  | 'traffic'
  | 'microbus'
  | 'motorcycle'
  | 'vehicles'
  | 'sedan'
  | 'rickshaw'
  | 'wallgen'
  | 'shopgen'
  | 'soundMix'
  | 'horizon'

interface BaseParam {
  path: string
  label: string
  folder?: string
  description?: string
  unit?: string
  /** Validated and saved, but edited somewhere other than the config's folder. */
  hidden?: boolean
}

export interface NumberParam extends BaseParam {
  type: 'number'
  min: number
  max: number
  step: number
}

export interface ColorParam extends BaseParam {
  type: 'color'
}

export interface BooleanParam extends BaseParam {
  type: 'boolean'
}

export interface SelectParam extends BaseParam {
  type: 'select'
  options: Array<{ label: string; value: string | number }>
}

export type ParamSpec = NumberParam | ColorParam | BooleanParam | SelectParam

export interface ConfigSchema<T = Record<string, any>> {
  name: ConfigName
  label: string
  file: string
  note?: string
  params: ParamSpec[]
  defaults: T
}

export type PatchMsg =
  | {
      type: 'patch'
      config: ConfigName
      patch: Record<string, any>
      originId: string
      ts: number
    }
  | {
      type: 'reset'
      config: ConfigName
      originId: string
      ts: number
    }
  | {
      type: 'saved'
      config: ConfigName
      data: Record<string, any>
      originId: string
      ts: number
    }

export interface NavBookmark {
  id: string
  label: string
  group: 'station' | 'landmark' | 'preset'
  x: number
  y: number
  z: number
  yaw: number
  pitch: number
  chainage: number
  hour?: number
}
