// The properties of a road and of a road point, for copy and paste, and writing the measures of a point to the
// road ends that hold them. Pure and tested.
import type { End } from './bend.ts'
import { overlay, pointRef, setBend, setCap, setPoint, type EndCap, type PointRef, type PointValues, type RoadEdit, type RoadNet } from './roadedit.ts'
import type { Road, RoadEnd } from './types.ts'

/** A road end the measures of a point go to; `turn`: its road runs the other way, so left is right there. */
export type Write = { ref: PointRef; turn: boolean }
/** left and right as the first of the writes runs. */
export function writePoint(net: RoadNet, writes: readonly Write[], values: PointValues): RoadEdit[] {
  const top = overlay(net)
  for (const { ref, turn } of writes) top.add(setPoint(top.net, ref, turn ? { left: values.right, right: values.left, foot: values.foot } : values))
  return top.edits()
}

const ROAD_KEYS = ['type', 'link', 'surface', 'oneway', 'name', 'median', 'fence', 'barrier', 'internal'] as const
export type RoadProps = Pick<Road, (typeof ROAD_KEYS)[number]>
export function roadProps(road: Road): RoadProps {
  return Object.fromEntries(ROAD_KEYS.flatMap((k) => (road[k] === undefined ? [] : [[k, road[k]]]))) as RoadProps
}
/** The road with all of those properties and none of its own; its points, ends and median insets stay. */
export function withRoadProps(road: Road, props: RoadProps): Road {
  const out = { ...road } as Record<string, unknown>
  for (const k of ROAD_KEYS) delete out[k]
  return { ...out, ...props } as Road
}

/**
 * Widths and footpath of a point, its bend radius and its end; `r` is there only when copied from a point that
 * can bend, `cap` only from a dead end.
 */
export type PointProps = { left?: number; right?: number; foot?: number; r?: number; cap?: EndCap }
/** A point to paste on: where its measures are written, and the node whose bend or whose dead end it is, if it has one. */
export type PointPlace = { writes: Write[]; bend?: string; dead?: string }

/** The point of a node between two roads or at a dead end; null at a crossing. */
export function placeOf(net: RoadNet, nodeId: string): PointPlace | null {
  const ref = pointRef(net, nodeId)
  if (!ref) return null
  const roads = net.at(nodeId).length
  return { writes: [{ ref, turn: false }], ...(roads === 2 ? { bend: nodeId } : {}), ...(roads === 1 ? { dead: nodeId } : {}) }
}

export function pointProps(net: RoadNet, place: PointPlace): PointProps {
  const { ref } = place.writes[0]
  const { left, right, foot }: RoadEnd = net.road(ref.road)?.ends?.[ref.end as End] ?? {}
  const node = place.bend ? net.node(place.bend) : undefined
  const dead = place.dead ? net.node(place.dead) : undefined
  return { ...(left !== undefined && { left }), ...(right !== undefined && { right }), ...(foot !== undefined && { foot }), ...(node && { r: node.r }), ...(dead && { cap: dead.cap ?? 'square' }) }
}

/** Gives all these points the measures, as one set of edits; what the copied one has not is automatic. */
export function pastePoints(net: RoadNet, places: readonly PointPlace[], props: PointProps): RoadEdit[] {
  const top = overlay(net)
  for (const place of places) {
    top.add(writePoint(top.net, place.writes, { left: props.left ?? null, right: props.right ?? null, foot: props.foot ?? null }))
    const node = place.bend && 'r' in props ? top.net.node(place.bend) : undefined
    if (node && node.r !== props.r) top.add([setBend(node, props.r)])
    const dead = place.dead && props.cap ? top.net.node(place.dead) : undefined
    if (dead && (dead.cap ?? 'square') !== props.cap) top.add([setCap(dead, props.cap!)])
  }
  return top.edits()
}
