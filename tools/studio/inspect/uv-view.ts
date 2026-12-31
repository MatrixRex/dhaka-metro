// The mesh inspector's 2D panel: the selection's UV triangles over the material's texture.
import * as T from 'three'
import type { Edge } from './edges'

export interface UvSelection {
  uvs: Float32Array | null
  corners: ArrayLike<number>
  tris: number[]
  seams: Edge[]
  texture: T.Texture | null
  /** Anything to say about the texture, e.g. that several materials are in the selection. */
  note: string
}

export type UvFit = 'selection' | 'texture'

const css = (hex: number) => `#${hex.toString(16).padStart(6, '0')}`

/** The texture's picture as something a canvas can draw, or null. */
function pictureOf(texture: T.Texture): CanvasImageSource | null {
  const image = texture.image as { width?: number; height?: number; data?: ArrayBufferView } | null
  if (!image?.width || !image.height || (texture as T.CompressedTexture).isCompressedTexture) return null
  if (!image.data) return image as unknown as CanvasImageSource
  const data = image.data
  if (!(data instanceof Uint8Array || data instanceof Uint8ClampedArray) || data.length !== image.width * image.height * 4) return null
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), image.width, image.height), 0, 0)
  return canvas
}

export function createUvView(host: HTMLElement, seamColour: number) {
  const root = document.createElement('div')
  root.className = 'uv-panel'
  root.hidden = true
  root.innerHTML = `<div class="uv-head"><span class="uv-title">UV</span><span class="uv-fit">
    <button type="button" data-fit="selection">Selection</button><button type="button" data-fit="texture">Whole texture</button>
    </span></div><canvas></canvas><div class="uv-note"></div>`
  host.appendChild(root)
  const canvas = root.querySelector('canvas')!
  const note = root.querySelector<HTMLElement>('.uv-note')!
  const buttons = [...root.querySelectorAll<HTMLButtonElement>('button')]
  let fit: UvFit = 'selection'
  let selection: UvSelection | null = null

  function draw() {
    for (const b of buttons) b.classList.toggle('is-active', b.dataset.fit === fit)
    if (root.hidden) return
    const size = canvas.clientWidth || 380
    const ratio = Math.min(devicePixelRatio || 1, 2)
    canvas.width = canvas.height = Math.round(size * ratio)
    const g = canvas.getContext('2d')!
    g.setTransform(ratio, 0, 0, ratio, 0, 0)
    g.clearRect(0, 0, size, size)
    if (!selection) {
      note.textContent = 'Click an object to see its UVs.'
      return
    }
    const { uvs, corners, tris, seams, texture } = selection
    if (!uvs) {
      note.textContent = 'This mesh has no UVs.'
      return
    }
    const picture = texture ? pictureOf(texture) : null
    const image = texture?.image as { width: number; height: number } | undefined
    const tw = picture ? image!.width : 1
    const th = picture ? image!.height : 1
    // UVs as the texture is sampled, laid out so that the picture stands upright: y runs down, as in the file
    const transform = new T.Matrix3()
    if (texture) {
      if (texture.matrixAutoUpdate) texture.updateMatrix()
      transform.copy(texture.matrix)
    }
    const flip = !texture || texture.flipY
    const point = new T.Vector2()
    const at = (v: number): [number, number] => {
      point.set(uvs[v * 2], uvs[v * 2 + 1]).applyMatrix3(transform)
      return [point.x * tw, (flip ? 1 - point.y : point.y) * th]
    }

    const box = new T.Box2()
    for (const t of tris) for (let k = 0; k < 3; k++) box.expandByPoint(point.fromArray(at(corners[t * 3 + k])).clone())
    let cx = tw / 2, cy = th / 2, span = Math.max(tw, th)
    if (fit === 'selection' && !box.isEmpty()) {
      cx = (box.min.x + box.max.x) / 2
      cy = (box.min.y + box.max.y) / 2
      // a selection on one texel still shows the texels round it
      span = Math.max(box.max.x - box.min.x, box.max.y - box.min.y, picture ? 24 : 0.02)
    }
    const scale = (size * 0.9) / span
    const x = (u: number) => (u - cx) * scale + size / 2
    const y = (v: number) => (v - cy) * scale + size / 2

    // texture or checkerboard, repeated over what is in view when the UVs run past it
    const tile = (from: number, to: number, unit: number) => [Math.floor(from / unit), Math.floor(to / unit)]
    const half = size / 2 / scale
    const [i0, i1] = tile(cx - half, cx + half, tw)
    const [j0, j1] = tile(cy - half, cy + half, th)
    const checker = (i: number, j: number) => {
      for (let a = 0; a < 8; a++)
        for (let b = 0; b < 8; b++) {
          g.fillStyle = (a + b) % 2 ? '#3a3c42' : '#55585f'
          g.fillRect(x((i + a / 8) * tw), y((j + b / 8) * th), (tw / 8) * scale + 0.5, (th / 8) * scale + 0.5)
        }
    }
    g.imageSmoothingEnabled = scale < 2
    const repeats = texture?.wrapS === T.RepeatWrapping || texture?.wrapT === T.RepeatWrapping || !picture
    if ((i1 - i0 + 1) * (j1 - j0 + 1) <= 100) {
      for (let i = i0; i <= i1; i++)
        for (let j = j0; j <= j1; j++) {
          const home = i === 0 && j === 0
          if (!home && !repeats) continue
          checker(i, j)
          if (!picture) continue
          g.globalAlpha = home ? 1 : 0.45
          g.drawImage(picture, x(i * tw), y(j * th), tw * scale, th * scale)
          g.globalAlpha = 1
        }
    }
    g.strokeStyle = 'rgba(255,255,255,0.5)'
    g.lineWidth = 1
    g.strokeRect(x(0), y(0), tw * scale, th * scale)

    const path = (ids: number[], close: boolean) => {
      ids.forEach((v, k) => {
        const [u, w] = at(v)
        if (k) g.lineTo(x(u), y(w))
        else g.moveTo(x(u), y(w))
      })
      if (close) g.closePath()
    }
    g.beginPath()
    for (const t of tris) path([corners[t * 3], corners[t * 3 + 1], corners[t * 3 + 2]], true)
    g.fillStyle = 'rgba(61,123,255,0.14)'
    g.fill()
    g.lineWidth = 2.5
    g.strokeStyle = 'rgba(0,0,0,0.55)'
    g.stroke()
    g.lineWidth = 1
    g.strokeStyle = '#ffffff'
    g.stroke()
    g.beginPath()
    for (const { sides } of seams) for (const side of sides) path(side, false)
    g.lineWidth = 2
    g.strokeStyle = css(seamColour)
    g.stroke()

    // triangles shrunk to a point (a plain colour texel) would otherwise not be seen
    let dots = 0
    for (const t of tris) {
      const [a, b, c] = [0, 1, 2].map((k) => at(corners[t * 3 + k]))
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) * scale > 2 || Math.hypot(c[0] - a[0], c[1] - a[1]) * scale > 2) continue
      dots++
      g.beginPath()
      g.arc(x(a[0]), y(a[1]), 4, 0, Math.PI * 2)
      g.strokeStyle = '#ffffff'
      g.lineWidth = 1.5
      g.stroke()
    }
    note.textContent = [
      picture ? `texture ${tw} x ${th}` : texture ? 'texture cannot be drawn here: checkerboard' : 'no texture: checkerboard',
      dots ? `${dots} triangles on a single point (circled)` : '',
      selection.note,
    ]
      .filter(Boolean)
      .join(' · ')
  }

  for (const b of buttons) {
    b.addEventListener('click', () => {
      fit = b.dataset.fit as UvFit
      draw()
    })
  }

  return {
    show(on: boolean) {
      root.hidden = !on
      draw()
    },
    set(next: UvSelection | null) {
      selection = next
      draw()
    },
    dispose() {
      root.remove()
    },
  }
}
