// The pedalling legs of the cycle rickshaw and the cycle van. The vertex shader turns the crank with
// the wheels and solves both legs from it, so a rider needs no skeleton and no work on the CPU.
//
// All points are (y, z) from the crank's axle. Angles turn like the wheels: from up to forwards.
// pedals.json has the measures, which tools/vehicle-preview/pedal/mesh.py models the legs by:
//   wheel  radius of the wheels, which roll the distance that turns the crank
//   gear   turns of the crank for one of the wheels
//   axis   the crank's axle: height, and place behind the front axle
//   crank  its length; hip, thigh and shin are the leg's; ankle is from the pedal, with the foot level
//   tilt   the foot's angle, toes up: the middle, and how far it swings
//   rest   the crank angle in degrees at which the left leg is modelled, 0 with its pedal at the top
import pedals from './pedals.json' with { type: 'json' }

export { pedals as PEDALS }

export type Point = [y: number, z: number]
export interface Leg {
  pedal: Point
  ankle: Point
  knee: Point
  /** Turn of the ring of vertices round each joint. */
  turn: { foot: number; ankle: number; knee: number }
}

const rotate = (a: number, [y, z]: readonly number[]): Point => [
  Math.cos(a) * y - Math.sin(a) * z,
  Math.sin(a) * y + Math.cos(a) * z,
]

/** One leg with its own pedal at `angle`, in radians. The shader below does the same. */
export function legPose(angle: number): Leg {
  const { crank, hip, thigh, shin, tilt } = pedals
  const pedal = rotate(angle, [crank, 0])
  const foot = -tilt[0] - tilt[1] * Math.sin(angle)
  const heel = rotate(foot, pedals.ankle)
  const ankle: Point = [pedal[0] + heel[0], pedal[1] + heel[1]]
  const [y, z] = [ankle[0] - hip[0], ankle[1] - hip[1]]
  const reach = Math.hypot(y, z)
  const down = Math.atan2(z, -y)
  // Forwards from straight down: the thigh bends ahead of the line to the ankle, the shin behind it.
  const a = down + Math.acos((thigh ** 2 + reach ** 2 - shin ** 2) / (2 * thigh * reach))
  const b = down - Math.acos((shin ** 2 + reach ** 2 - thigh ** 2) / (2 * shin * reach))
  return {
    pedal,
    ankle,
    knee: [hip[0] - thigh * Math.cos(a), hip[1] + thigh * Math.sin(a)],
    // Halfway between the two limbs that meet there, so that the skin folds evenly.
    turn: { foot, ankle: (foot - b) / 2, knee: -(a + b) / 2 },
  }
}

const n = (value: number) => value.toFixed(6)
const vec2 = ([y, z]: readonly number[]) => `vec2(${n(y)},${n(z)})`

/** `turnPedals(place, normal, part, travel, seed)`, with `place` in (y, z) from the crank's axle. */
export function pedalGlsl() {
  const { wheel, gear, crank, hip, thigh: t, shin: s, ankle, tilt, rest } = pedals
  const at = (rest * Math.PI) / 180
  const [left, right] = [legPose(at), legPose(at + Math.PI)]
  const pick = (value: (leg: Leg) => string) => `(right?${value(right)}:${value(left)})`
  return /* glsl */ `
mat2 rolled(float a){return mat2(cos(a),sin(a),-sin(a),cos(a));}
// Pedalling legs: see pedals.ts. PEDAL in types.ts numbers the parts.
void turnPedals(inout vec2 place, inout vec2 facing, bool right, float part, float travel, float seed){
 float angle=mod(travel,${n((2 * Math.PI * wheel) / gear)})*${n(gear / wheel)}+6.283185*fract(seed*.618034);
 vec2 centre=vec2(0.), was=vec2(0.); float turn=angle-${n(at)};
 if(part<3.5){
  if(right)angle+=3.141593;
  vec2 pedal=${n(crank)}*vec2(cos(angle),sin(angle));
  float foot=${n(-tilt[0])}-${n(tilt[1])}*sin(angle);
  if(part>2.5){centre=pedal; was=${pick((l) => vec2(l.pedal))}; turn=foot-${pick((l) => n(l.turn.foot))};}
  else{
   vec2 heel=pedal+rolled(foot)*${vec2(ankle)}, leg=heel-${vec2(hip)};
   float reach=length(leg), down=atan(leg.y,-leg.x);
   float a=down+acos((reach*reach+${n(t * t - s * s)})/(${n(2 * t)}*reach));
   float b=down-acos((reach*reach-${n(t * t - s * s)})/(${n(2 * s)}*reach));
   if(part>1.5){centre=heel; was=${pick((l) => vec2(l.ankle))}; turn=.5*(foot-b)-${pick((l) => n(l.turn.ankle))};}
   else{centre=${vec2(hip)}+${n(t)}*vec2(-cos(a),sin(a)); was=${pick((l) => vec2(l.knee))}; turn=-.5*(a+b)-${pick((l) => n(l.turn.knee))};}
  }
 }
 mat2 by=rolled(turn); place=centre+by*(place-was); facing=by*facing;
}
`
}
