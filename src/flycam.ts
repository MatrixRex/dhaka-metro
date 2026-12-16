// Free no-clip camera for looking around the line. Position is kept in surveyed metres,
// so it stays valid when the world's origin is moved.
import * as T from 'three/webgpu'
import { line6 } from './route'

const MOVES: Record<string, [number, number, number]> = {
  KeyW: [0, 0, -1],
  KeyS: [0, 0, 1],
  KeyA: [-1, 0, 0],
  KeyD: [1, 0, 0],
  KeyQ: [0, -1, 0],
  KeyE: [0, 1, 0],
  Space: [0, 1, 0],
}

export function createFlycam() {
  const position = new T.Vector3()
  const rotation = new T.Euler(0, 0, 0, 'YXZ')
  const held = new Set<string>()
  const step = new T.Vector3()
  let active = false,
    speed = 30,
    chainage = 0,
    hint: HTMLElement | undefined,
    shown = 0

  addEventListener('keydown', (e) => {
    if (!active || e.ctrlKey || e.altKey || e.metaKey) return
    if (e.code in MOVES || e.code.startsWith('Shift')) {
      e.preventDefault()
      held.add(e.code)
    }
  })
  addEventListener('keyup', (e) => held.delete(e.code))
  addEventListener('blur', () => held.clear())

  /** The point of the line nearest to the camera, searched coarsely and then finely. */
  function nearest() {
    let best = 0,
      gap = Infinity
    const search = (from: number, to: number, by: number) => {
      for (let s = from; s <= to; s += by) {
        const f = line6.frame(s),
          d = (f.x - position.x) ** 2 + (f.z - position.z) ** 2
        if (d < gap) {
          gap = d
          best = s
        }
      }
    }
    search(0, line6.length, 100)
    search(Math.max(0, best - 100), Math.min(line6.length, best + 100), 5)
    return best
  }

  return {
    position,
    rotation,
    get active() {
      return active
    },
    get chainage() {
      return chainage
    },
    /** Takes over from wherever the game camera was looking. */
    enter(from: T.Vector3, facing: T.Quaternion) {
      active = true
      position.copy(from)
      rotation.setFromQuaternion(facing)
      rotation.z = 0
      chainage = nearest()
      hint = document.createElement('div')
      hint.id = 'flyhint'
      hint.className = 'glass'
      document.body.append(hint)
      document.body.classList.add('flying')
      shown = 0
    },
    exit() {
      active = false
      held.clear()
      hint?.remove()
      document.body.classList.remove('flying')
    },
    look(dx: number, dy: number) {
      rotation.y -= dx * 0.0035
      rotation.x = T.MathUtils.clamp(rotation.x - dy * 0.0035, -1.55, 1.55)
    },
    wheel(delta: number) {
      speed = T.MathUtils.clamp(speed * Math.exp(-delta * 0.0012), 2, 600)
      shown = 0
    },
    update(dt: number) {
      step.set(0, 0, 0)
      let height = 0
      for (const code of held) {
        const move = MOVES[code]
        if (!move) continue
        step.x += move[0]
        step.z += move[2]
        height += move[1]
      }
      const fast = held.has('ShiftLeft') || held.has('ShiftRight') ? 4 : 1
      // Forward follows where the camera points; up and down are always vertical.
      step.applyEuler(rotation)
      step.y += height
      if (step.lengthSq()) {
        position.addScaledVector(step.normalize(), speed * fast * Math.min(0.1, dt))
        position.y = Math.max(0.5, position.y)
        chainage = nearest()
      }
      const now = performance.now()
      if (hint && now - shown > 150) {
        shown = now
        hint.textContent = `Free camera · WASD move · Q/E down/up · Shift faster · drag to look · wheel speed (${Math.round(speed)} m/s) · F2 hide · V exit  |  ${(chainage / 1000).toFixed(2)} km · ${position.y.toFixed(1)} m high`
      }
    },
  }
}
