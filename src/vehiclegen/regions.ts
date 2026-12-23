// Vehicles whose parts change colour one by one, and whose cloth and boards wear. The atlas holds such a part as neutral folds and wear round
// mid grey, a mask texture says which region each texel is in, and the seed picks one colour per
// region from a curated list. Everything else keeps the atlas colour.
import * as T from 'three'
import { registerLiveHandler } from '../editor/live.ts'
import { acceptConfigHmr } from '../editor/store.ts'
import defaults from './rickshaw-colours.json' with { type: 'json' }

export type RickshawColours = typeof defaults

/** The lists a colour can come from. */
type Region = 'seat' | 'hoodTop' | 'hoodSide' | 'hoodBack' | 'shirt' | 'lungi' | 'wood' | 'frame'
/** What the mask's red, green, blue, yellow, magenta and white mean on one type. */
export type Regions = readonly [Region | null, Region | null, Region | null, Region | null, Region | null, Region | null]
export const RICKSHAW: Regions = ['seat', 'hoodTop', 'hoodSide', 'hoodBack', 'shirt', 'lungi']
export const VAN: Regions = ['seat', 'wood', 'frame', null, 'shirt', 'lungi']
/** Van decks, whose green is boards instead of cloth. */
export const boarded = (regions?: Regions) => !!regions?.includes('wood')
/** The longest list the shader can hold. */
const MOST = 12

let colours: RickshawColours = defaults
/** OKLab, to compare the two tones of the hood. */
let labs: Record<'hoodTop' | 'hoodSide', number[][]>

const colourList = () => ({ value: Array.from({ length: RICKSHAW.length * MOST }, () => new T.Color()) })
const colourLists = new Map([RICKSHAW, VAN].map((regions) => [regions, colourList()]))
const uniforms = {
  /** How much one vehicle's cloth is lighter or darker than another's. */
  regionFade: { value: 0 },
  /** Sun bleaching, then cracks and scuffs, on the oldest hood and seat. */
  clothWear: { value: new T.Vector2() },
  /** Silvering by sun and rain, then stains, on the oldest boards. */
  boardWear: { value: new T.Vector2() },
}

function oklab(hex: string) {
  const { r, g, b } = new T.Color(hex)
  const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0515 * b)
  const m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b)
  const s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b)
  return [0.2105 * l + 0.7936 * m - 0.0041 * s, 1.978 * l - 2.4286 * m + 0.4506 * s, 0.0259 * l + 0.7828 * m - 0.8087 * s]
}

export function applyRickshawColours(next: RickshawColours) {
  colours = next
  labs = { hoodTop: next.hoodTop.map(oklab), hoodSide: next.hoodSide.map(oklab) }
  for (const [regions, { value }] of colourLists)
    regions.forEach((region, r) => {
      if (!region) return
      if (next[region].length > MOST) throw new RangeError(`At most ${MOST} colours for ${region}`)
      next[region].forEach((hex, i) => value[r * MOST + i].set(hex))
    })
  uniforms.regionFade.value = next.fade
  uniforms.clothWear.value.set(next.bleach, next.scuffs)
  uniforms.boardWear.value.set(next.silver, next.stains)
}
applyRickshawColours(defaults)
registerLiveHandler('rickshaw', applyRickshawColours)
if (import.meta.hot) {
  import.meta.hot.accept('./rickshaw-colours.json', (m) => m && acceptConfigHmr('rickshaw', m))
}

function pick(seed: number, salt: number, count: number) {
  let h = Math.imul((seed + 1) ^ Math.imul(salt + 1, 0x9e3779b1), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  h = Math.imul(h ^ (h >>> 16), 0x27d4eb2f)
  return ((h ^ (h >>> 15)) >>> 0) % count
}

/** OKLab distance between a colour of the top and one of the sides. */
export const hoodContrast = (top: number, side: number) =>
  Math.hypot(...labs.hoodTop[top].map((v, k) => v - labs.hoodSide[side][k]))

/** The colour of each region for a seed, as indices into its list. The sides of a hood step on to the
 * next colour when they come out nearly the same as the top. */
export function regionPicks(seed: number, regions = RICKSHAW): [number, number, number, number, number, number] {
  const [seat, top, first, back, shirt, lungi] = regions.map((region, salt) => (region ? pick(seed, salt, colours[region].length) : 0))
  if (regions !== RICKSHAW) return [seat, top, first, back, shirt, lungi]
  const n = colours.hoodSide.length
  let side = first
  for (let i = 1; i < n && hoodContrast(top, side) < colours.minContrast; i++) side = (first + i) % n
  return [seat, top, side, back, shirt, lungi]
}

/** What a material needs besides its atlas and mask. */
export const regionUniforms = (regions: Regions) => ({ ...uniforms, regionColour: colourLists.get(regions)! })

/** Fragment shader, outside main. The instance attributes `body` and `stripe` hold the picks. */
export const regionPars = /* glsl */ `
#ifdef REGIONS
uniform vec3 regionColour[${RICKSHAW.length * MOST}];
uniform float regionFade;
uniform vec2 clothWear;
#ifdef BOARDS
uniform vec2 boardWear;
#endif
vec3 regionPick(int region,float index){return regionColour[region*${MOST}+int(index+.5)];}
#endif
`

/** Fragment shader, once \`texel\` is known. Red is the seat, green the top of the hood, blue its
 * sides, yellow its back, magenta the shirt, white the lungi, and cyan the painted body, which
 * keeps its own colours for now. With BOARDS green is the deck and blue the frame. */
export const regionFragment = /* glsl */ `
 #ifdef REGIONS
 // How much of this is the cloth of the hood or the seat, which wears in its own way.
 float cloth;
 #ifdef BOARDS
 float board;
 #endif
 {
  vec3 m=texture2D(segmentMap,texCoord).rgb;
  float lungi=min(m.r,min(m.g,m.b)); m-=lungi;
  float back=min(m.r,m.g), painting=min(m.g,m.b), shirt=min(m.r,m.b);
  vec4 region=clamp(vec4(m.r-back-shirt,m.g-back-painting,m.b-painting-shirt,back),0.,1.);
  cloth=min(1.,dot(region,vec4(1.)));
  vec3 plain=pow(texel.rgb,vec3(2.2));
  vec3 dye=regionPick(0,bodyPaint.x)*region.x+regionPick(1,bodyPaint.y)*region.y+regionPick(2,bodyPaint.z)*region.z
   +regionPick(3,stripePaint.x)*region.w+regionPick(4,stripePaint.y)*shirt+regionPick(5,stripePaint.z)*lungi;
  // Mid grey in the atlas leaves the colour as it is in the list.
  albedo=plain*(1.-clamp(cloth+shirt+lungi,0.,1.))
   +plain*2.*dye*(1.+regionFade*(2.*fract(sin(state.z*12.9898)*43758.5453)-1.));
  #ifdef BOARDS
  cloth=region.x; board=region.y;
  #endif
 }
 // One texel wide edges for alpha to coverage, and a plain cut where there is no multisampling.
 float cut=clamp((texel.a-.5)/max(fwidth(texel.a),.02)+.5,0.,1.);
 if(cut<=0.)discard;
 #endif
`

/** Fragment shader, once `place` is known. The wear patterns suit a bus. On a body a metre wide there
 * would be one patch or none, so they are finer here, and hard use shows sooner. */
export const regionScale = /* glsl */ `
 #ifdef REGIONS
 // The body is narrower and shorter than the footprint, and the way round it is measured by that.
 #ifdef BOARDS
 place=spot(tint*vec3(1.15,1.,1.),axis.y>.73);
 #else
 place=spot(tint*vec3(1.4,1.,1.25),axis.y>.73);
 #endif
 place.at*=2.2; place.dx*=2.2; place.dy*=2.2; place.loop*=2.2;
 damage=min(1.,damage*1.5);
 #endif
`

/** Fragment shader, after the wear of painted metal and with its maps: what sun and use do to the
 * cloth. Each mask changes the colour and the gloss together. */
export const regionWear = /* glsl */ `
 #if defined(REGIONS)&&defined(SURFACE)
 if(cloth>0.){
  // Some hoods are new, some are years old. A battered rickshaw rarely has a new one.
  float age=clamp(hash(vec2(seed*.347,31.))*.65+damage*.4,0.,1.);
  float broad=worn(filmMap,place,.14,offset.yx).g;
  vec3 use=worn(wearMap,place,.35,offset.yx).rgb;
  float grey=dot(albedo,vec3(.2126,.7152,.0722));
  // Sun takes out colour and shine, most of it from above.
  float bleach=cloth*clothWear.x*age*(.4+.6*max(0.,N.y))*smoothstep(.0,.55,broad+.25*age);
  albedo=mix(albedo,mix(vec3(grey),albedo,.6)*1.12+vec3(.035,.032,.028),bleach);
  gloss=mix(gloss,.12,bleach);
  // Cracks and scuffs show the pale backing of the vinyl.
  float scuff=cloth*clothWear.y*age*smoothstep(.2,.7,max(use.g,use.b*.55));
  albedo=mix(albedo,mix(albedo,vec3(.36,.33,.29),.65),scuff);
  gloss=mix(gloss,.07,scuff);
 }
 #ifdef BOARDS
 if(board>0.){
  float age=clamp(hash(vec2(seed*.347,37.))*.75+damage*.35,0.,1.);
  vec3 broad=worn(filmMap,place,.17,offset.yx).rgb;
  // Sun and rain turn bare wood grey and quite dull, most of it on top.
  float grey=dot(albedo,vec3(.2126,.7152,.0722));
  float silver=board*boardWear.x*age*(.35+.65*max(0.,N.y))*smoothstep(.05,.5,broad.g+.2*age);
  albedo=mix(albedo,vec3(grey)*vec3(1.2,1.19,1.16)+.012,silver);
  gloss=mix(gloss,.05,silver);
  // Loads leave dark stains, a little greasy.
  float stain=board*boardWear.y*smoothstep(.42,.72,broad.r+.25*age*hash(vec2(seed*.193,41.)));
  albedo*=1.-.55*stain;
  gloss=mix(gloss,.24,stain);
  // Where they were dragged the wood is fresh and pale.
  float drag=board*boardWear.y*age*smoothstep(.35,.8,worn(wearMap,place,.3,offset).g);
  albedo=mix(albedo,albedo*1.5+vec3(.03,.022,.014),drag*.7);
 }
 #endif
 #endif
`
/** Last in the fragment shader. */
export const regionCoverage = /* glsl */ `
 #ifdef REGIONS
 gl_FragColor.a=cut;
 #endif
`

/** Mip levels the atlas is laid out for: tiles start and end on multiples of eight texels. */
const LEVELS = 5
/** Holes hold this alpha in the file, because a canvas forgets the colour of clear texels. */
const CLEAR = 26 / 255

/**
 * An atlas whose cut-out tiles keep their covered area in the first mip levels, so that spokes and
 * frills do not thin out. In the smaller ones spokes fade, which leaves the ring of the wheel.
 */
export function cutoutTexture(image: HTMLImageElement, cutouts: number[][]) {
  const { width, height } = image
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(image, 0, 0)
  const base = new Uint8Array(ctx.getImageData(0, 0, width, height).data)
  const mipmaps = cutoutMips(base, width, height, cutouts)
  const texture = new T.DataTexture(mipmaps[0].data, width, height)
  texture.mipmaps = mipmaps as unknown as T.DataTexture['mipmaps']
  texture.generateMipmaps = false
  texture.minFilter = T.LinearMipmapLinearFilter
  texture.magFilter = T.LinearFilter
  texture.needsUpdate = true
  return texture
}

export function cutoutMips(base: Uint8Array, width: number, height: number, cutouts: number[][]) {
  for (let i = 3; i < base.length; i += 4) base[i] = Math.max(0, Math.round(((base[i] / 255 - CLEAR) / (1 - CLEAR)) * 255))
  const levels = [{ data: base, width, height }]
  /** Box averages before any scaling, so that errors do not add up. */
  let alpha: Float32Array = Float32Array.from({ length: width * height }, (_, i) => base[i * 4 + 3] / 255)
  const covered = (a: Float32Array, w: number, [x, y, tw, th]: number[], level: number, gain: number) => {
    let n = 0
    for (let j = y >> level; j < (y + th) >> level; j++)
      for (let i = x >> level; i < (x + tw) >> level; i++) n += +(a[j * w + i] * gain >= 0.5)
    return n / ((tw >> level) * (th >> level))
  }
  const area = cutouts.map((tile) => covered(alpha, width, tile, 0, 1))
  for (let level = 1; level < LEVELS; level++) {
    const from = levels[level - 1]
    const w = width >> level,
      h = height >> level
    const data = new Uint8Array(w * h * 4)
    const next = new Float32Array(w * h)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const at = [0, 1, from.width, from.width + 1].map((d) => (y * 2 * from.width + x * 2) + d)
        // A little weight for clear texels too: their colour was spread from the edge.
        const weight = at.map((i) => alpha[i] + 0.004)
        const sum = weight[0] + weight[1] + weight[2] + weight[3]
        for (let k = 0; k < 3; k++)
          data[(y * w + x) * 4 + k] = Math.round(at.reduce((s, i, n) => s + from.data[i * 4 + k] * weight[n], 0) / sum)
        next[y * w + x] = at.reduce((s, i) => s + alpha[i], 0) / 4
      }
    const gains = new Float32Array(w * h).fill(1)
    if (level < 3)
      cutouts.forEach((tile, c) => {
        let low = 0.25,
          high = 4
        for (let i = 0; i < 12; i++) {
          const middle = (low + high) / 2
          if (covered(next, w, tile, level, middle) < area[c]) low = middle
          else high = middle
        }
        for (let j = tile[1] >> level; j < (tile[1] + tile[3]) >> level; j++)
          gains.fill(high, j * w + (tile[0] >> level), j * w + ((tile[0] + tile[2]) >> level))
      })
    for (let i = 0; i < w * h; i++) data[i * 4 + 3] = Math.round(Math.min(1, next[i] * gains[i]) * 255)
    levels.push({ data, width: w, height: h })
    alpha = next
  }
  return levels
}
