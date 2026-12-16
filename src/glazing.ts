import { createProbes, type Rig } from './probes'
import * as T from 'three/webgpu'
import {
  cubeTexture,
  positionWorld,
  normalView,
  positionViewDirection,
  reflectVector,
  uniform,
  vec3,
  mix,
} from 'three/tsl'

export function glazing(renderer: T.WebGPURenderer, scene: T.Scene, shadow: T.DirectionalLightShadow, rig: Rig) {
  const probes = createProbes(renderer, scene, shadow, rig)
  const probe = [uniform(new T.Vector3()), uniform(new T.Vector3())]
  const axis = uniform(new T.Vector3(0, 0, 1))
  const interior = uniform(0)
  const glazing = new T.MeshBasicNodeMaterial({
    side: T.DoubleSide,
    transparent: true,
    depthWrite: false,
    forceSinglePass: true,
  })
  const right = vec3(axis.z, 0, axis.x.negate())
  // The interior maps were baked looking down the car, the exterior ones along world axes.
  const carSpace = (v: typeof positionWorld) => vec3(v.dot(right), v.y, v.dot(axis))
  const relative = positionWorld.sub(probe[0]).dot(axis).add(mix(probes.exterior[0].z, probes.interior[0].z, interior))
  const weight = mix(relative.sub(3).div(33).clamp(), relative.sub(1).div(4).clamp(), interior)
  const samples = probes.exterior.map(({ target }, i) => {
    const offset = positionWorld.sub(probe[i])
    const along = offset.dot(axis)
    const near = offset.add(axis.mul(along.clamp(-13, 13).sub(along)))
    const ray = mix(reflectVector, carSpace(reflectVector as typeof positionWorld), interior)
      .add(mix(near, carSpace(near as unknown as typeof positionWorld), interior).mul(0.028))
      .normalize()
    return cubeTexture(target.texture, ray)
  })
  const reflected = mix(samples[0].rgb, samples[1].rgb, weight)
  const grazing = normalView.dot(positionViewDirection).abs().oneMinus().pow(3)
  const tint = vec3(0.008, 0.024, 0.043)
  glazing.colorNode = mix(tint, reflected.mul(vec3(0.57, 0.78, 1.0)), grazing.mul(0.4).add(0.56))
  glazing.opacityNode = mix(grazing.mul(0.31).add(0.666), grazing.mul(0.17).add(0.083), interior)
  glazing.name = 'Laminated reflective safety glass'
  function update(p: number, inside: boolean, low: boolean) {
    probes.aim(inside, probe[0].value, probe[1].value, axis.value)
    interior.value = inside ? 1 : 0
    const pair = inside ? probes.interior : probes.exterior
    samples[0].value = pair[0].texture
    samples[1].value = pair[1].texture
    probes.advance(p, low)
  }
  return { glass: glazing, update, prepareExterior: probes.prepareExterior, loadInterior: probes.loadInterior }
}
