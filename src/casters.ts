// An instanced mesh is drawn into every cascade whole. When its instances are written nearest
// first, each cascade need only draw those close enough to throw a shadow into it.
import type * as T from 'three'

/** Cascade texels wider than this, in metres, show only the bulk of a shadow. */
const COARSE = 0.04

const coarse = (camera: T.Camera) => (camera.userData.texel ?? 0) > COARSE

/** Casts into the fine cascades only, or into the coarse ones only. */
export function castByDetail(mesh: T.Mesh | T.InstancedMesh, into: 'fine' | 'coarse') {
  const many = mesh as T.InstancedMesh
  let count = 0
  mesh.onBeforeShadow = (_renderer, _object, _camera, shadowCamera) => {
    count = many.count
    if (into === 'fine' && coarse(shadowCamera)) many.count = 0
    if (into === 'coarse' && coarse(shadowCamera)) many.count = many.instanceMatrix.count
  }
  mesh.onAfterShadow = () => {
    many.count = count
  }
}

/**
 * `distances` holds each instance's distance from the camera, ascending. Pass `all` while
 * warming, when everything must be drawn once.
 */
export function cullCasters(mesh: T.InstancedMesh, distances: number[], all: () => boolean) {
  let count = 0
  mesh.onBeforeShadow = (_renderer, _object, _camera, shadowCamera) => {
    count = mesh.count
    const reach: number | undefined = shadowCamera.userData.reach
    if (reach === undefined || all()) return
    let low = 0,
      high = Math.min(count, distances.length)
    while (low < high) {
      const middle = (low + high) >> 1
      if (distances[middle] < reach) low = middle + 1
      else high = middle
    }
    mesh.count = low
  }
  mesh.onAfterShadow = () => {
    mesh.count = count
  }
}
