import { buildLayout, cellPx } from '../../src/vehiclegen/layout.ts'
import { SPECS, axles } from '../../src/vehiclegen/specs.ts'
import type { VehicleSpec } from '../../src/vehiclegen/types.ts'

function canvas(size = 1024) {
  const c = document.createElement('canvas')
  c.width = c.height = size
  return c.getContext('2d', { willReadFrequently: true })!
}
const images: Record<string, HTMLImageElement> = {}
const white = '#ffffff',
  body = '#ff0000',
  stripe = '#00ff00',
  trim = '#0000ff'
function paint(spec: VehicleSpec) {
  const { cells } = buildLayout(spec),
    base = canvas(),
    map = canvas()
  const bus = spec.type === 'city-bus',
    { L, H } = spec.dims
  function fill(name: string, mask: string, gray = 255) {
    const { x, y, w, h } = cells[name]
    base.fillStyle = 'rgb(' + [gray, gray, gray] + ')'
    map.fillStyle = mask
    for (const ctx of [base, map]) ctx.fillRect(x - 2, y - 2, w + 4, h + 4)
  }
  function paste(name: string, file: string, x: number, y: number, w: number, h: number) {
    const c = cells[name],
      img = images[file]
    base.drawImage(img, x * img.width, y * img.height, w * img.width, h * img.height, c.x, c.y, c.w, c.h)
  }
  map.fillStyle = 'black'
  map.fillRect(0, 0, 1024, 1024)
  fill('flatBody', body)
  fill('flatStripe', stripe)
  fill('flatTrim', trim)
  fill('flatWhite', 'black')
  fill('flatDark', 'black', 32)
  fill('flatChrome', 'black', 180)
  fill('flatFabric', 'black', 70)
  fill('flatLight', 'black', 220)
  fill('top', bus ? stripe : body)
  for (const side of ['sideL', 'front', 'rear']) {
    fill(side, bus ? stripe : body)
    const c = cells[side]
    for (const ctx of [base, map]) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(c.x, c.y, c.w, c.h)
      ctx.clip()
      const p = (x: number, y: number) => cellPx(c, x, y)
      function shape(col: string, ...pts: [number, number][]) {
        ctx.fillStyle = col
        ctx.beginPath()
        pts.forEach((pt) => ctx.lineTo(...p(...pt)))
        ctx.closePath()
        ctx.fill()
      }
      if (bus && ctx === map) {
        shape(body, [-6, 0], [6, 0], [6, 0.76], [-6, 0.76])
        shape(trim, [-6, 0.77], [6, 0.77], [6, 0.83], [-6, 0.83])
        if (side === 'sideL') {
          for (const [z, width] of [
            [-0.62, 0.38],
            [-0.12, 0.86],
          ]) {
            shape(trim, [z, 0.8], [z + width, 0.8], [z + width - 1.77, 1.63], [z - 1.77, 1.63])
          }
        }
      }
      if (ctx === base) {
        const grad = ctx.createLinearGradient(0, c.y, 0, c.y + c.h)
        grad.addColorStop(0, '#00000008')
        grad.addColorStop(0.55, '#00000000')
        grad.addColorStop(1, '#00000055')
        ctx.fillStyle = grad
        ctx.fillRect(c.x, c.y, c.w, c.h)
        if (side === 'sideL') {
          const { frontZ, rearZ, wheelR } = axles(spec)
          for (const z of [frontZ, rearZ]) {
            const [x, y] = p(z, wheelR),
              r = (wheelR * c.w) / L
            const ao = ctx.createRadialGradient(x, y, r * 0.9, x, y, r * 1.36)
            ao.addColorStop(0, '#000000a0')
            ao.addColorStop(1, '#00000000')
            ctx.fillStyle = ao
            ctx.fillRect(c.x, c.y, c.w, c.h)
          }
          if (bus) {
            for (const z of [-4.9, -3.8, -1.55, -0.4, 0.75, 1.9]) {
              const [x, y] = p(z, 0.705)
              ctx.globalAlpha = 0.64
              ctx.drawImage(
                images['doors-glass'],
                0.025 * images['doors-glass'].width,
                0.832 * images['doors-glass'].height,
                0.255 * images['doors-glass'].width,
                0.16 * images['doors-glass'].height,
                x,
                y,
                (1.09 * c.w) / L,
                (0.405 * c.h) / H,
              )
            }
          }
        }
      }
      ctx.restore()
    }
  }
  const wheel = spec.frontWheel
  const light = wheel === 'moto' || (wheel === 'steel' && spec.type !== 'cng')
  paste(
    'wheel',
    light ? 'wheels-light' : 'wheels',
    wheel === 'wire' || wheel === 'alloy' || (light && wheel === 'steel') ? 0.5 : 0,
    wheel === 'wire' || spec.type === 'cng' ? 0.5 : 0,
    0.5,
    light ? 1 : 0.5,
  )
  fill('wood', stripe)
  fill('fabric', stripe)
  paste('wood', 'cycle-materials', 0.005, 0.005, 0.49, 0.49)
  paste('fabric', 'cycle-materials', 0.005, 0.505, 0.49, 0.49)
  paste('art', 'cycle-materials', 0.505, 0.505, 0.49, 0.49)
  paste('head', 'lamps-trim', 0.39, 0.013, 0.4, 0.264)
  paste('tail', 'lamps-trim', 0.41, 0.291, 0.33, 0.217)
  paste('pair', 'lamps-trim', 0.018, 0.017, 0.359, 0.268)
  paste('round', 'lamps-trim', 0.805, 0.012, 0.19, 0.29)
  paste('grille', 'lamps-trim', 0.011, 0.533, 0.48, 0.175)
  return { base: base.canvas.toDataURL('image/webp', 1), segments: map.canvas.toDataURL('image/webp', 1) }
}

export async function generate(urls: Record<string, string>) {
  await Promise.all(
    Object.entries(urls).map(async ([key, url]) => {
      const img = (images[key] = new Image())
      img.src = url
      await img.decode()
    }),
  )
  const output: Record<string, string> = {}
  for (const spec of Object.values(SPECS)) {
    if (spec.type === 'microbus') continue // tools/vehicle-preview/microbus bakes its atlas
    if (spec.type === 'city-bus') continue // tools/vehicle-preview/bus bakes its skins
    if (spec.type === 'sedan') continue // and tools/vehicle-preview/sedan the car's
    if (spec.type === 'truck') continue // so does tools/vehicle-preview/truck
    if (spec.type.startsWith('cycle')) continue // and tools/vehicle-preview/rickshaw and van
    if (spec.type === 'motorcycle') continue // see tools/vehicle-preview/motorcycle
    if (spec.type === 'pickup') continue // and tools/vehicle-preview/pickup
    const { base, segments } = paint(spec)
    output[spec.type] = base
    output[spec.type + '-segments'] = segments
  }
  for (const [key, channels] of Object.entries({
    film: ['dirt', 'road-dust', 'rain-streaks'],
    wear: ['rust', 'scratches', 'paint-chips'],
    impact: ['dents-normal', 'dents-normal', 'repaint-patches'],
  })) {
    const ctx = canvas(512),
      pixels = ctx.createImageData(512, 512)
    pixels.data.fill(255)
    channels.forEach((name, k) => {
      ctx.drawImage(images[name], 0, 0)
      const src = ctx.getImageData(0, 0, 512, 512)
      for (let i = 0; i < pixels.data.length; i += 4)
        pixels.data[i + k] = src.data[i + (name === 'dents-normal' ? k : 0)]
    })
    ctx.putImageData(pixels, 0, 0)
    output[key] = ctx.canvas.toDataURL('image/webp', 1)
  }
  return output
}
