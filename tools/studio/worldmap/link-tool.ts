// The Crossover and Scissors tools: the two tracks under the pointer light up with a ghost of what a
// click adds there; press and drag to set the length (back to run it the other way). See
// ../../../src/metro/link-edit.ts and yard.ts for what they make.
import { linkAt, linkTrack, resizeLink } from '../../../src/metro/link-edit.ts'
import { footOn, layYard, placeOn, type LaidLink, type Yard } from '../../../src/metro/yard.ts'
import type { MetroLink, TrackJoin } from '../../../src/worldmap/types.ts'
import { yardOf } from './metro-edit'
import type { SelectTool } from './select-tool'
import type { MapStore } from './store'
import type { EditorTool } from './toolbox'
import type { Point } from './view'

export const linkName = (to: TrackJoin['to']) => (to === 0 ? 'southbound' : to === 1 ? 'northbound' : to)

/** The curves of a link's ways, as laid; `shown`: as a drag has it now. */
export const linkLines = (store: MapStore, id: string, shown = false): ArrayLike<number>[] => yardOf(store, shown).links.get(id)?.routes.map((r) => r.curve.xz) ?? []

export type LinkPart = 'move' | 'toe' | 'far'
/** The handles of a link: its middle and its two ends; only the middle of one that cannot be laid. */
export function linkHandles(store: MapStore, id: string, shown = false): { part: LinkPart; x: number; z: number }[] {
  const curve = yardOf(store, shown).links.get(id)?.routes[0]?.curve
  if (!curve) {
    const f = store.get('metroLinks', id) as unknown as MetroLink | undefined
    return f ? [{ part: 'move', x: f.x, z: f.z }] : []
  }
  const at = (part: LinkPart, i: number) => ({ part, x: curve.xz[2 * i], z: curve.xz[2 * i + 1] })
  const last = curve.xz.length / 2 - 1
  return [at('move', last >> 1), at('toe', 0), at('far', last)]
}

/** A drag shorter than this, pixels, is a click. */
const DRAG_PX = 8

export function createLinkTool(kind: MetroLink['kind'], env: { store: MapStore; select: SelectTool; redraw(): void; scale(): number; done(): void; say(text: string, bad?: boolean): void }): EditorTool {
  const { store, select } = env
  const Kind = kind === 'scissors' ? 'Scissors' : 'Crossover'
  let hover: Point | null = null
  /** What a press holds, until it is let go. */
  let held: MetroLink | null = null

  const made = (link: MetroLink): { laid: LaidLink; yard: Yard; why: string } => {
    const yard = layYard(store.state.metroTracks.features, yardOf(store), store.trackLine(), false, [...store.state.metroLinks.features, link], store.trackPorts())
    return { laid: yard.links.get(link.id)!, yard, why: yard.warnings.filter((w) => w.id === link.id).map((w) => w.text).join(', ') }
  }
  const under = (at: Point): MetroLink | null => {
    const found = linkAt(yardOf(store), store.trackLine(), [at.x, at.z], kind)
    return found && { id: 'ml0', ...found }
  }
  const refused = () => {
    const why = select.refusal(['metroLinks'])
    if (why) env.say(why, true)
    return !!why
  }
  const reset = () => {
    hover = held = null
    env.redraw()
  }
  return {
    id: kind,
    label: Kind,
    key: kind === 'scissors' ? 'u' : 'j',
    cursor: 'crosshair',
    pointerDown(at) {
      if (refused()) return
      held = under(at)
      hover = at
      env.redraw()
    },
    pointerMove(at) {
      hover = at
      if (held) {
        const on = linkTrack(yardOf(store), store.trackLine(), held.from)!
        const d = footOn(on.curve, at.x, at.z).s - footOn(on.curve, held.x, held.z).s
        const { length: _, ...plain } = held
        held = Math.abs(d) * env.scale() > DRAG_PX ? resizeLink(held, on, 'far', [at.x, at.z], made(held).laid.length) : { ...plain, dir: held.dir }
      }
      env.redraw()
    },
    pointerUp(_, ev) {
      if (!held) return
      const link: MetroLink = { ...held, id: store.newId('metroLinks') }
      held = null
      if (!store.commit(`Add ${kind}`, [{ layer: 'metroLinks', id: link.id, after: link }])) return
      const why = made(link).why
      if (!ev.shiftKey) env.done()
      select.select(ev.shiftKey ? null : { layer: 'metroLinks', id: link.id })
      env.say(why ? `${Kind} added: ${why}. Ctrl+Z undoes it.` : `${Kind} added. Ctrl+Z undoes it.`, !!why)
      env.redraw()
    },
    overlay(g) {
      const link = held ?? (hover && under(hover))
      if (!link || !hover) return
      const { ctx } = g
      const { laid, yard, why } = made(link)
      const stroke = (xz: ArrayLike<number>, color: string, width: number) => {
        ctx.beginPath()
        for (let i = 0; i < xz.length; i += 2) (i ? ctx.lineTo(xz[i], xz[i + 1]) : ctx.moveTo(xz[i], xz[i + 1]))
        ctx.lineWidth = width * g.px
        ctx.strokeStyle = color
        ctx.stroke()
      }
      // Only the two tracks to be joined light up, a little past both ends.
      const from = Math.min(laid.toe, laid.far) - 20,
        to = Math.max(laid.toe, laid.far) + 20
      const first = linkTrack(yard, store.trackLine(), link.from)!
      for (const id of [link.from, link.to]) {
        const on = linkTrack(yard, store.trackLine(), id)!
        const [a, b] = [from, to].map((s) => footOn(on.curve, ...placeOn(first.curve, s, first.u0)).s).sort((p, q) => p - q)
        const n = Math.max(1, Math.ceil((b - a) / 4))
        stroke(Array.from({ length: n + 1 }, (_, i) => placeOn(on.curve, a + ((b - a) * i) / n, on.u0)).flat(), 'rgba(126,224,255,0.8)', 2)
      }
      for (const route of laid.routes) {
        stroke(route.curve.xz, 'rgba(10,12,15,0.85)', 5)
        stroke(route.curve.xz, why ? '#ffb020' : '#ffd23f', 2.5)
      }
      const text = why || `Click to add a ${kind}: ${linkName(link.from)} and ${linkName(link.to)}, ${Math.round(laid.length)} m`
      g.label(text, hover.x, hover.z, { dy: -16, size: 11, fill: why ? '#ffb020' : '#ffe08a' })
    },
    activate() {
      select.select(null)
      reset()
    },
    deactivate: reset,
    keyDown(e) {
      if (!held || e.key !== 'Escape') return false
      reset()
      return true
    },
    hint: () => (hover && !under(hover) ? 'Move over two tracks side by side' : `Click to add a ${kind}, drag to set its length. Shift keeps the tool, Esc leaves.`),
    help: [
      `Move over two tracks side by side: a ghost shows the ${kind} a click adds there, at a standard 1:9 length.`,
      'Press and drag to set the length; drag back past the start to run it the other way. Shift-click adds one and keeps the tool. Esc leaves.',
      'Amber is allowed, with a warning: a sharp curve, another turnout in the way. Ctrl+Z undoes.',
      'Select (V) then slides it by its middle handle and sets the length by its end handles.',
    ],
  }
}
