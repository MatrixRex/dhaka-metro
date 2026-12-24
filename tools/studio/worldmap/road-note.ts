// A note on the map about the finished roads: that they are being worked out, or what keeps them from it.
// Without it a road that does not change looks the same as one that is on its way.
import type { RoadLiveState } from './road-live'

/** A solve that is over sooner than this is not mentioned. */
const PATIENCE = 250

export function createRoadNote(host: HTMLElement, goTo: (x: number, z: number) => void) {
  const el = document.createElement('div')
  el.className = 'worldmap-roads'
  el.hidden = true
  const text = document.createElement('span')
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = 'Show'
  el.append(text, button)
  host.append(el)
  let timer = 0
  let at: { x: number; z: number } | null = null
  // The map would take the press for one of its own.
  for (const type of ['pointerdown', 'dblclick', 'wheel'] as const) el.addEventListener(type, (e) => e.stopPropagation())
  button.addEventListener('click', () => at && goTo(at.x, at.z))

  function put(words: string, bad: boolean) {
    text.textContent = words
    el.classList.toggle('is-bad', bad)
    button.hidden = !bad || !at
    el.hidden = !words
  }
  return {
    show(s: RoadLiveState) {
      window.clearTimeout(timer)
      const lost = s.left.find((i) => Number.isFinite(i.x)) ?? null
      at = s.error ? s.where : lost && { x: lost.x, z: lost.z }
      if (s.busy) {
        const working = () => put('Updating the roads…', false)
        if (el.hidden) timer = window.setTimeout(working, PATIENCE)
        else working()
      } else if (s.error) put(`The roads are not rebuilt: ${s.error}`, true)
      else if (s.left.length) put(`Left out of the roads: ${s.left.map((i) => `${i.id}, ${i.msg}`).join('; ')}`, true)
      else put('', false)
    },
    dispose() {
      window.clearTimeout(timer)
      el.remove()
    },
  }
}
