import {stage} from './loading'
import '@fontsource/noto-sans-bengali/bengali-700.css'
import './style.css'
import {
  createElement,
  Trophy,
  TrainFront,
  Volume2,
  VolumeX,
  Camera,
  Settings,
  Pause,
  Play,
  MapPin,
  ArrowUp,
  ArrowDown,
  DoorClosed,
  Keyboard,
  X,
  RotateCcw,
  ChevronsUp,
  ChevronsDown,
  Bot,
  Move3d,
  Megaphone,
  Route,
  Map as MapIcon,
} from 'lucide'
import { Service } from './service'
import { Sim, stations } from './sim'
import { legTargets } from './timetable'
import { TrainAudio } from './audio'
import { createWorld } from './world'
import { DEFAULT_HOUR } from './daynight'
import { createMapView } from './mapview'
import { buildCityDescription } from './sound/city'
import { autopilot, northbound } from './auto'

const $ = (id: string) => document.getElementById(id)!
const icon = (node: Parameters<typeof createElement>[0]) => createElement(node).outerHTML
const presets: [string, number, number][] = [
  ['Uttara 3 stops', 0, 2],
  ['Mirpur', 3, 8],
  ['Central', 8, 15],
  ['Full line', 0, stations.length - 1],
]
const ROUTE_KEY = 'dhaka-metro.route'
function savedRoute() {
  try {
    const { from, to } = JSON.parse(localStorage.getItem(ROUTE_KEY) ?? '{}')
    if (Number.isInteger(from) && Number.isInteger(to) && from >= 0 && from < to && to < stations.length)
      return { from: from as number, to: to as number }
  } catch {}
  return { from: 0, to: stations.length - 1 }
}
const QUALITY_KEY = 'dhaka-metro.quality'
const levels = ['Auto', 'Low', 'Balanced', 'High', 'Custom']
function savedQuality() {
  try {
    const saved = localStorage.getItem(QUALITY_KEY)
    if (saved && levels.includes(saved)) return saved
  } catch {}
  return 'Auto'
}
const TIME_KEY = 'dhaka-metro.time'
const speeds: [number, string][] = [
  [0, 'Freeze'],
  [1, '1×'],
  [4, '4×'],
  [15, '15×'],
]
function savedTime() {
  let hour = DEFAULT_HOUR,
    speed = 1
  try {
    const saved = JSON.parse(localStorage.getItem(TIME_KEY) ?? '{}')
    if (typeof saved.hour === 'number' && saved.hour >= 0 && saved.hour < 24) hour = saved.hour
    if (speeds.some(([v]) => v === saved.speed)) speed = saved.speed
  } catch {}
  return { hour, speed }
}
let time = savedTime()
/** The address can start at another hour or speed, without saving it. */
function startTime() {
  const query = new URLSearchParams(location.search)
  const hour = parseFloat(query.get('hour') ?? ''),
    speed = parseFloat(query.get('timespeed') ?? '')
  return {
    hour: hour >= 0 && hour < 24 ? hour : time.hour,
    speed: speed >= 0 && speed <= 600 ? speed : time.speed,
  }
}
const timeOfDay = (hour: number) => {
  const minutes = Math.floor(hour * 60 + 1e-6) % 1440
  return String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0')
}
function saveTime() {
  try {
    localStorage.setItem(TIME_KEY, JSON.stringify(time))
  } catch {}
}
let route = savedRoute()
let sim = new Sim(route.from, route.to),
  targets = legTargets(route.from, route.to),
  service = new Service(targets, route.from)
const audio = new TrainAudio()
const clock = (seconds: number) =>
  Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')
const button = (id: string, title: string, svg: Parameters<typeof icon>[0]) =>
  `<button id="${id}" title="${title}" aria-label="${title}">${icon(svg)}</button>`
const point = (v: number, r: number) => {
  const a = ((v * 2.6 - 130) * Math.PI) / 180
  return [110 + Math.sin(a) * r, 110 - Math.cos(a) * r]
}
const arc = (v: number, r: number) => `M${point(0, r)} A${r} ${r} 0 ${v > 69.23 ? 1 : 0} 1 ${point(v, r)}`
const ticks = Array.from({ length: 51 }, (_, i) => {
  const [x, y] = point(i * 2, 84),
    [a, b] = point(i * 2, i % 5 ? 80 : 75),
    [tx, ty] = point(i * 2, 64)
  return `<line x1="${x}" y1="${y}" x2="${a}" y2="${b}" stroke="${i > 40 ? '#ff806e' : '#ebf4f7'}" stroke-width="${i % 5 ? 1 : 2}"/>${i % 10 ? '' : '<text x="' + tx + '" y="' + ty + '">' + i * 2 + '</text>'}`
}).join('')
const controls = [
  ['A / D', 'Power up / brake'],
  ['F', 'Coast'],
  ['B', 'Station brake (B5)'],
  ['W / S', 'Reverser up / down'],
  ['Space', 'Emergency brake'],
  ['T', 'Open / close doors'],
  ['H', 'Horn'],
  ['C', 'Change camera'],
  ['M', 'Map of the line'],
  ['O', 'Automatic trains'],
  ['V', 'Free camera (inspection)'],
  ['1 / 2 / 3 / 4', 'Exterior / cab / roof / passenger'],
  ['Drag / scroll', 'Look around / zoom exterior'],
  ['F2', 'Hide / show interface'],
  ['Esc', 'Pause / resume'],
]
$('hud').innerHTML = `

<header>
<div class="brand glass"><i>${icon(TrainFront)}</i><div>Dhaka Metro<small>MRT LINE 6</small></div></div>
<div class="station glass"><div class="row"><div>${icon(MapPin)}</div><div class="grow"><small id="nextLabel">NEXT STATION</small><b id="stop"></b></div><strong id="distance"></strong></div><div class="track"><div id="progress"></div></div><div id="strip"></div><div class="ends"><span id="first"></span><span id="final"></span></div><div id="ahead"></div><div id="due"></div></div>
<nav>${button('map', 'Map (M)', MapIcon)}${button('sound', 'Sound', Volume2)}${button('camera', 'Change camera (C)', Camera)}${button('auto', 'Automatic trains (O)', Bot)}${button('noclip', 'Free camera, for inspection (V)', Move3d)}${button('settings', 'Settings', Settings)}${button('pause', 'Pause (Esc)', Pause)}</nav>
</header>
<canvas id="minimap" title="Map (M)" aria-label="Map of the line around the train"></canvas>
<div class="speed glass">
<svg viewBox="0 0 220 220"><path d="${arc(100, 92)}" stroke="#ffffff38"/><path id="arc"/>${ticks}</svg>
<div class="reading"><strong id="speed"></strong>km/h</div><div id="limit"></div></div>
<div class="bottom"><button id="notice" aria-live="polite"></button><div id="modes"><button id="start" title="Assisted braking (Enter)">${icon(Play)}Practice</button><button id="challenge" class="glass">${icon(Trophy)}Timetable</button><button id="route" class="glass">${icon(Route)}Route</button></div>
<div id="shortcuts" class="glass"><button id="help">${icon(Keyboard)} Controls</button><button id="horn"><kbd>H</kbd>${icon(Megaphone)} Horn</button><button id="open"><kbd>T</kbd> Doors</button></div></div>
<div class="controller glass">
<div class="row"><small>MASTER CONTROLLER</small><b id="state"></b></div>
<div id="segments">${Array.from({ length: 13 }, (_, i) => `<button title="${i === 0 ? 'Emergency brake' : i < 8 ? 'Brake ' + (8 - i) : i === 8 ? 'Coast' : 'Power ' + (i - 8)}" data-notch="${i - 8}"></button>`).join('')}</div>
<div class="pair"><button id="minus">${icon(ChevronsDown)}Brake <kbd>D</kbd></button><button id="plus">${icon(ChevronsUp)}Power <kbd>A</kbd></button></div>
<div class="pair info"><button id="dir" title="Cycle direction at rest"></button><button id="doors"></button></div></div>
<dialog><div class="row"><h2 id="title"></h2>${button('close', 'Close', X)}</div><article id="modal"></article><button id="back">Resume</button></dialog>`
const dialog = document.querySelector('dialog')!
let view = 0,
  muted = false,
  started = false,
  paused = false,
  quality = savedQuality(),
  last = 0,
  lastPaint = 0
let world: Awaited<ReturnType<typeof createWorld>>
let maps: ReturnType<typeof createMapView>
// Automatic running: the player's train drives itself and trains run on the other track.
let auto: ReturnType<typeof autopilot> | undefined,
  oncoming: ReturnType<typeof northbound> | undefined,
  service_time = 0,
  finished = 0
function setAuto(on: boolean) {
  if (on === !!auto) return
  $('auto').classList.toggle('on', on)
  $('auto').setAttribute('aria-pressed', String(on))
  finished = 0
  if (!on) {
    auto = undefined
    world.setOncoming(undefined)
    return
  }
  sim.assisted = true
  auto = autopilot(sim)
  oncoming ??= northbound()
  begin()
}
// The train drives itself behind the start menu until the player picks how to play.
const inMenu = () => !document.body.classList.contains('moving')
function selfDrive() {
  setAuto(true)
  document.body.classList.remove('moving')
}
function toggleFly() {
  audio.horn(false)
  $('noclip').classList.toggle('on', world.toggleFly(sim))
}
const mapState = () => ({ position: sim.position, from: sim.from, to: sim.to, next: sim.next })
// Static HUD nodes only; dialog contents are rebuilt and looked up each time.
const ui = Object.fromEntries(
  [
    'speed',
    'limit',
    'stop',
    'nextLabel',
    'arc',
    'distance',
    'progress',
    'state',
    'due',
    'ahead',
    'dir',
    'doors',
    'notice',
  ].map((id) => [id, $(id)]),
)
const notches = [...document.querySelectorAll<HTMLButtonElement>('[data-notch]')]
let arcSpeed = -1,
  arcOver: boolean | undefined
const label = (id: string, t: string) => {
  const node = ui[id] ?? $(id)
  if (node.textContent !== t) node.textContent = t
}
let dots: HTMLElement[] = []
function drawStrip() {
  $('strip').innerHTML = stations
    .slice(route.from, route.to + 1)
    .map((s) => `<i title="${s.en}"></i>`)
    .join('')
  dots = [...$('strip').querySelectorAll('i')]
  label('first', stations[route.from].en)
  label('final', stations[route.to].en)
}
function refresh() {
  const n = sim.notch,
    v = Math.round(sim.speed),
    d = sim.distance
  const station = stations[sim.next],
    previous = stations[sim.next - 1].at
  label('speed', String(v))
  label('limit', String(sim.limit))
  label('stop', station.en)
  const ahead = sim.upcoming
  label(
    'ahead',
    ahead && ahead.distance < 1000
      ? 'Limit ' + ahead.limit + ' km/h in ' + Math.round(ahead.distance / 10) * 10 + ' m'
      : '',
  )
  dots.forEach((dot, i) => {
    const k = i + sim.from
    const name = k < sim.next || (k === sim.next && sim.berthed) ? 'passed' : k === sim.next ? 'next' : ''
    if (dot.className !== name) dot.className = name
  })
  label('nextLabel', sim.berthed ? 'AT PLATFORM' : 'NEXT STATION')
  if (v !== arcSpeed) {
    arcSpeed = v
    ui.arc.setAttribute('d', arc(Math.min(100, v), 92))
  }
  if (sim.overspeed !== arcOver) {
    arcOver = sim.overspeed
    ui.arc.style.stroke = arcOver ? '#ff7967' : 'var(--green)'
  }
  label(
    'distance',
    Math.abs(d) > 1000
      ? (d / 1000).toFixed(2) + ' km'
      : (Math.abs(d) < 15 ? d.toFixed(1) : Math.round(d)) + ' m',
  )
  ui.progress.style.width =
    Math.max(0, Math.min(100, ((sim.position - previous) / (station.at - previous)) * 100)) + '%'
  label('state', n === 0 ? 'Coast' : n === -8 ? 'Emergency' : n > 0 ? 'P' + n : 'B' + -n)
  ui.state.style.color = n < 0 ? '#ff9b83' : 'var(--green)'
  for (const el of notches) {
    const k = Number(el.dataset.notch)
    const name = k === 0 ? 'zero' : k < 0 && k >= n ? 'brake' : k > 0 && k <= n ? 'power' : ''
    if (el.className !== name) el.className = name
  }
  const dir = ['Reverse', 'Neutral', 'Forward'][sim.reverser + 1],
    door = sim.doors ? 'Open' : 'Closed'
  if (ui.dir.textContent !== dir) ui.dir.innerHTML = icon(sim.reverser < 0 ? ArrowDown : ArrowUp) + dir
  if (ui.doors.textContent !== door) ui.doors.innerHTML = icon(DoorClosed) + door
  const due = service.due
  const arriving = service.results.find((r) => r.stop === sim.next)
  const countdown = clock(Math.ceil(Math.abs(due)))
  label(
    'due',
    sim.assisted
      ? ''
      : arriving
        ? 'Stop score · ' + arriving.total + ' / 100'
        : (due >= 0 ? 'Due in ' : 'Late by ') + countdown + '   ·   ' + service.score + ' pts',
  )
  let msg = sim.message
  if (!msg && started) {
    const approach = d * sim.reverser
    if (sim.berthed)
      msg = sim.doors
        ? sim.dwell
          ? 'Boarding · ' + Math.ceil(sim.dwell) + ' s'
          : 'Press T to close doors'
        : 'Press T to open doors'
    else if (sim.overspeed) msg = 'Overspeed · Apply brakes'
    else if (d < -6 && sim.reverser !== -1)
      msg = sim.speed ? 'Stop and reverse to the marker' : 'Select reverse with S twice'
    else if (!sim.speed && sim.reverser === 1 && n <= 0) msg = 'Press A to apply power'
    else if (
      sim.assisted &&
      sim.notch === -5 &&
      approach >= 0 &&
      Math.abs(approach - sim.brakingDistance) < 6
    )
      msg = 'Hold B5 to stop at marker'
    else if (sim.assisted && approach > 0 && sim.speed > 2 && approach < sim.brakingDistance + 65) {
      const gap = approach - sim.brakingDistance
      msg =
        gap > 5
          ? 'Brake in ' + Math.round(gap) + ' m · Press B'
          : gap < -5
            ? 'Increase braking · Aim for ±6 m'
            : n === -5
              ? 'Hold B5 to stop at marker'
              : 'Press B now · Station brake'
    }
  }
  label('notice', msg)
  maps?.mini($('minimap') as HTMLCanvasElement, mapState())
  const action = msg.includes('Press B now')
    ? 'b'
    : msg.includes('Press T')
      ? 't'
      : msg.includes('Press A')
        ? 'a'
        : ''
  ui.notice.toggleAttribute('disabled', !action)
  ui.notice.onclick = action ? () => drive(action) : null
  if (sim.complete && !paused && !auto) show('Run complete')
}
function begin() {
  if (paused) return
  audio.start()
  started = true
  document.body.classList.add('moving')
}
function change(v: number) {
  view = v
  world.switchView(v)
  document.body.classList.toggle('cab', v === 1)
}
function resume() {
  if (sim.complete) {
    reset()
    return
  }
  paused = false
  dialog.close()
}
function reset() {
  setAuto(false)
  sim = new Sim(route.from, route.to)
  targets = legTargets(route.from, route.to)
  service = new Service(targets, route.from)
  world.setTime(startTime().hour)
  world.rebuild(route.from)
  drawStrip()
  started = false
  paused = false
  change(0)
  dialog.close()
  document.body.classList.remove('moving')
  refresh()
}
function show(title: string) {
  paused = true
  audio.horn(false)
  // At once: a hidden tab draws no more frames.
  audio.hush()
  dialog.classList.toggle('wide', title === 'Map')
  label('title', title)
  document.body.classList.remove('immersive')
  let content = ''
  if (title === 'Map') content = '<canvas id="fullmap"></canvas><small>SCROLL TO ZOOM · DRAG TO PAN · M TO CLOSE</small>'
  else if (title === 'Controls')
    content =
      '<div class="list">' +
      controls.map(([k, t]) => `<p>${t}<kbd>${k}</kbd></p>`).join('') +
      '</div><p>Stop within 6 m of the marker. Open the doors, wait five seconds, then close them to depart.</p>'
  else if (title === 'Settings') {
    const g = world.getGraphics()
    const s = g.settings
    const row = <T extends string | number>(labelText: string, attr: string, current: T, opts: [T, string][]) =>
      `<small>${labelText}</small><div class="choices">${opts.map(([val, name]) => `<button class="${val === current ? 'selected' : ''}" data-${attr}="${val}">${name}</button>`).join('')}</div>`
    content =
      row('GRAPHICS MODE', 'level', g.mode, levels.map((q) => [q, q] as [string, string])) +
      `<p>Auto detects your GPU (<b>${g.tier.toUpperCase()}</b>) and runs a short frame-time probe${g.probed ? ' (tuned)' : ' (pending)'}. Changing any setting below switches to Custom.</p>` +
      row('RESOLUTION SCALE', 'scale', Math.round(s.scale * 100), [[60, '60%'], [70, '70%'], [85, '85%'], [100, '100%']]) +
      row('ANTI-ALIASING', 'aa', s.aa, [['off', 'Off'], ['fxaa', 'FXAA'], ['msaa2', '2× MSAA'], ['msaa4', '4× MSAA'], ['smaa', 'SMAA']]) +
      row('AMBIENT OCCLUSION', 'ao', s.ao, [['off', 'Off'], ['half', 'Half'], ['full', 'Full']]) +
      row('SHADOWS', 'shadows', s.shadows, [['low', 'Low'], ['medium', 'Med'], ['high', 'High']]) +
      row('DISTANT SKYLINE', 'horizon', s.horizon, [['off', 'Off'], ['ray35', '0.35× Fast'], ['ray50', '0.5×'], ['ray100', '1×']]) +
      row('WORLD DETAIL (LOD)', 'lod', s.lod, [['low', 'Low'], ['balanced', 'Balanced'], ['high', 'High']]) +
      row('REFLECTIONS', 'probes', s.probes, [['off', 'Off'], ['low', 'Low'], ['balanced', 'Balanced'], ['high', 'High']]) +
      row('BLOOM', 'bloom', s.bloom, [['off', 'Off'], ['low', 'Low'], ['high', 'High']]) +
      row('CAB CCTV', 'cctv', s.cabCctv ? 'on' : 'off', [['off', 'Off'], ['on', 'On']]) +
      row('MOTION BLUR', 'blur', s.blur, [['off', 'Off'], ['low', 'Low'], ['high', 'High']]) +
      `<small>TIME OF DAY</small><p>Now <b id="now">${timeOfDay(world.clock.hour)}</b> · a run starts at <select id="hour">${Array.from({ length: 48 }, (_, i) => `<option value="${i / 2}"${i / 2 === time.hour ? ' selected' : ''}>${timeOfDay(i / 2)}</option>`).join('')}</select></p><div class="choices">${speeds.map(([v, name]) => '<button class="' + (v === (world.clock.frozen ? 0 : world.clock.speed) ? 'selected' : '') + '" data-speed="' + v + '">' + name + '</button>').join('')}</div><p>The clock runs while you drive. At 1× an hour takes 4 minutes.</p><small>ACTIVE RENDERER</small><p id="gpu"></p><p>${world.stats()}</p><p>On Windows, set your browser to High performance in System → Display → Graphics and restart it to request the dedicated GPU.</p><small>ABOUT</small><p>Map data © OpenStreetMap contributors, available under the <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">Open Database License</a>.</p><p>Calls to prayer: recordings by Aaqib Azeez and Adam-synagda (CC0), and at Fajr by Besim Azemi, Islamic Center Malmö (<a href="https://commons.wikimedia.org/wiki/File:Eid_al-Fitr_Fajr_azan_at_Malm%C3%B6_Mosque_-_19_August_2012.webm" target="_blank" rel="noopener">source</a>, <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noopener">CC BY 3.0</a>, shortened and mixed down to mono).</p>`
  }
  else if (title === 'Route') {
    const options = (first: number, last: number, chosen: number) =>
      stations
        .map((s, i) =>
          i < first || i > last
            ? ''
            : `<option value="${i}"${i === chosen ? ' selected' : ''}>${s.en}</option>`,
        )
        .join('')
    content = `<p>Choose where the run starts and ends. Trains run southbound.</p><div class="ride"><label><small>FROM</small><select id="from">${options(0, stations.length - 2, route.from)}</select></label><label><small>TO</small><select id="to">${options(1, stations.length - 1, route.to)}</select></label></div><div class="choices">${presets.map(([name, from, to]) => `<button data-from="${from}" data-to="${to}">${name}</button>`).join('')}</div>`
  } else if (title === 'Timetable') {
    const legs = sim.to - sim.from
    content = `<p>Drive ${legs} ${legs === 1 ? 'stop' : 'stops'} to ${stations[sim.to].en} without brake prompts or automatic alignment. Each leg has its own target from the doors closing: <b>${clock(targets[sim.from + 1])}</b> to ${stations[sim.from + 1].en}, ${clock(targets.reduce((a, b) => a + b, 0))} of running in all.</p><small>100 POINTS PER STOP</small><p>Stop on the marker for 40 points. Arrive within three seconds for 35. Keep the final 25 by avoiding hard braking and overspeed.</p><p>Press B for B5 or adjust the controller with A and D. Stop within 6 m and use T for doors.</p>`
  } else if (title === 'Run complete') {
    content = sim.assisted
      ? '<p>All stops served. Try Timetable for manual braking and a scored run.</p>'
      : '<h2>' +
        service.score +
        ' / ' +
        100 * (sim.to - sim.from) +
        '</h2><p>Timetable complete · ' +
        stations[sim.to].en +
        '</p>'
    content += '<div class="results">'
    for (const r of service.results) {
      content +=
        '<small>' +
        stations[r.stop].en.toUpperCase() +
        '</small><p>' +
        Math.abs(r.offset).toFixed(1) +
        ' m from marker · ' +
        Math.abs(r.delta).toFixed(1) +
        ' s ' +
        (r.delta < 0 ? 'early' : 'late') +
        '</p>'
      if (!sim.assisted)
        content +=
          '<p>Accuracy ' + r.accuracy + '/40 · Time ' + r.timing + '/35 · Comfort ' + r.comfort + '/25</p>'
    }
    content += '</div>'
  } else
    content = `<p>Line 6 · ${stations[sim.next].en} · ${Math.round(sim.speed)} km/h</p><button id="keys">${icon(Keyboard)} Controls</button><button id="reset">${icon(RotateCcw)} Restart run</button>`
  $('modal').innerHTML = content
  if ($('gpu')) label('gpu', world.api + ' · ' + world.gpu)
  document.querySelectorAll<HTMLButtonElement>('[data-level]').forEach(
    (el) =>
      (el.onclick = () => {
        quality = el.dataset.level!
        if (quality !== 'Custom') world.setQuality(quality)
        else world.setGraphics('Custom', {})
        show(title)
      }),
  )
  const bindSetting = (attr: string, apply: (v: string) => void) => {
    document.querySelectorAll<HTMLButtonElement>(`[data-${attr}]`).forEach((el) => {
      el.onclick = () => {
        apply(el.dataset[attr]!)
        quality = 'Custom'
        show(title)
      }
    })
  }
  bindSetting('scale', (v) => world.setGraphics('Custom', { scale: +v / 100 }))
  bindSetting('aa', (v) => world.setGraphics('Custom', { aa: v as any }))
  bindSetting('ao', (v) => world.setGraphics('Custom', { ao: v as any }))
  bindSetting('shadows', (v) => world.setGraphics('Custom', { shadows: v as any }))
  bindSetting('horizon', (v) => world.setGraphics('Custom', { horizon: v as any }))
  bindSetting('lod', (v) => world.setGraphics('Custom', { lod: v as any }))
  bindSetting('probes', (v) => world.setGraphics('Custom', { probes: v as any }))
  bindSetting('bloom', (v) => world.setGraphics('Custom', { bloom: v as any }))
  bindSetting('cctv', (v) => world.setGraphics('Custom', { cabCctv: v === 'on' }))
  bindSetting('blur', (v) => world.setGraphics('Custom', { blur: v as any }))
  const hour = document.getElementById('hour') as HTMLSelectElement | null
  if (hour)
    hour.onchange = () => {
      time = { ...time, hour: +hour.value }
      saveTime()
      world.setTime(time.hour)
      label('now', timeOfDay(time.hour))
      world.draw(sim, 0, false)
    }
  document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach(
    (el) =>
      (el.onclick = () => {
        time = { ...time, speed: +el.dataset.speed! }
        saveTime()
        world.setTime(undefined, time.speed)
        show(title)
      }),
  )
  if ($('reset')) $('reset').onclick = reset
  if ($('keys')) $('keys').onclick = () => show('Controls')
  const from = document.getElementById('from') as HTMLSelectElement | null,
    to = document.getElementById('to') as HTMLSelectElement | null
  if (from && to) {
    from.onchange = () => {
      if (+to.value <= +from.value) to.value = String(+from.value + 1)
    }
    to.onchange = () => {
      if (+to.value <= +from.value) from.value = String(+to.value - 1)
    }
    document.querySelectorAll<HTMLButtonElement>('[data-from]').forEach(
      (el) =>
        (el.onclick = () => {
          from.value = el.dataset.from!
          to.value = el.dataset.to!
        }),
    )
  }
  $('back').onclick =
    title === 'Route'
      ? () => {
          route = { from: +from!.value, to: +to!.value }
          try {
            localStorage.setItem(ROUTE_KEY, JSON.stringify(route))
          } catch {}
          reset()
        }
      : title === 'Timetable'
      ? () => {
          if (started) reset()
          else resume()
          sim.assisted = false
          begin()
        }
      : resume
  label(
    'back',
    title === 'Route'
      ? 'Set route'
      : title === 'Timetable' ? 'Start timetable' : sim.complete ? 'Play again' : started ? 'Resume' : 'Back',
  )
  if (!dialog.open) dialog.showModal()
  // The canvas has no size until the dialog is on screen.
  if (title === 'Map') maps.explore($('fullmap') as HTMLCanvasElement, mapState())
}
function drive(key: string) {
  if (paused) return
  // Touching the controls takes over from the autopilot.
  if (key !== 'h') setAuto(false)
  begin()
  switch (key) {
    case 'a':
      sim.setNotch(sim.notch + 1)
      break
    case 'd':
      sim.setNotch(sim.notch - 1)
      break
    case 'b':
      sim.setNotch(-5)
      break
    case 'f':
      sim.setNotch(0)
      break
    case ' ':
      sim.setNotch(-8)
      break
    case 't':
      sim.toggleDoors()
      break
    case 'w':
      sim.setReverser(Math.min(1, sim.reverser + 1))
      break
    case 's':
      sim.setReverser(Math.max(-1, sim.reverser - 1))
      break
    case 'h':
      audio.horn(true)
      break
  }
  refresh()
}
function bind() {
  $('start').onclick = () => {
    if (started) reset()
    begin()
  }
  $('challenge').onclick = () => show('Timetable')
  $('route').onclick = () => show('Route')
  $('pause').onclick = () => show('Paused')
  $('map').onclick = $('minimap').onclick = () => show('Map')
  $('help').onclick = () => show('Controls')
  $('settings').onclick = () => show('Settings')
  $('sound').onclick = () => {
    audio.start()
    muted = !muted
    $('sound').innerHTML = icon(muted ? VolumeX : Volume2)
  }
  $('camera').onclick = () => change((view + 1) % 4)
  $('auto').onclick = () => setAuto(!auto)
  $('noclip').onclick = toggleFly
  $('close').onclick = $('back').onclick = resume
  dialog.oncancel = (e) => {
    e.preventDefault()
    resume()
  }
  $('minus').onclick = () => drive('d')
  $('plus').onclick = () => drive('a')
  $('doors').onclick = $('open').onclick = () => drive('t')
  $('dir').onclick = () => {
    begin()
    sim.setReverser(sim.reverser === -1 ? 1 : sim.reverser - 1)
  }
  $('horn').onpointerdown = (e) => {
    $('horn').setPointerCapture(e.pointerId)
    drive('h')
  }
  $('horn').onlostpointercapture = () => audio.horn(false)
  notches.forEach(
    (el) =>
      (el.onclick = () => {
        begin()
        sim.setNotch(Number(el.dataset.notch))
        refresh()
      }),
  )
  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return
    if (e.key.toLowerCase() === 'm') {
      e.preventDefault()
      if (e.repeat) return
      if (dialog.open && dialog.classList.contains('wide')) resume()
      else if (!paused) show('Map')
      return
    }
    if (paused) return
    if (e.key.toLowerCase() === 'v' || (world.flying && e.key === 'Escape')) {
      e.preventDefault()
      if (!e.repeat) toggleFly()
      return
    }
    if (e.key.toLowerCase() === 'o') {
      e.preventDefault()
      if (!e.repeat) setAuto(!auto)
      return
    }
    if (e.key === 'F2') {
      e.preventDefault()
      document.body.classList.toggle('immersive')
      return
    }
    // The free camera has the other keys to itself.
    if (world.flying) return
    const k = e.key.toLowerCase()
    if (
      ![
        'a',
        'd',
        'w',
        's',
        'f',
        'b',
        ' ',
        't',
        'h',
        'c',
        '1',
        '2',
        '3',
        '4',
        'escape',
        'enter',
        '?',
      ].includes(k)
    )
      return
    e.preventDefault()
    if (e.repeat && !['a', 'd'].includes(k)) return
    if (k === 'escape') show('Paused')
    else if (k === '?') show('Controls')
    else if ('1234'.includes(k)) change(+k - 1)
    else if (k === 'c') change((view + 1) % 4)
    else drive(k)
  })
  addEventListener('keyup', (e) => {
    if (e.key.toLowerCase() === 'h') audio.horn(false)
  })
  addEventListener('blur', () => audio.horn(false))
  // Browsers keep sound off until the player touches the page.
  for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => audio.start(), { once: true })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && started && !paused) show('Paused')
  })
}
function frame(t: number) {
  const dt = last ? (t - last) / 1000 : 0
  last = t
  // Under manual control the train holds still while the free camera is looking around.
  if (started && !paused && (auto || !world.flying)) {
    const delta = Math.min(0.15, dt)
    if (auto) {
      auto()
      service_time += delta
      world.setOncoming(oncoming!.nearest(service_time, sim.position - 60))
      // At the end of the run, wait a moment and start again.
      finished = sim.complete ? finished + delta : 0
      if (finished > 8) {
        const menu = inMenu()
        reset()
        if (menu) selfDrive()
        else setAuto(true)
      }
    }
    sim.step(delta)
    service.step(sim, delta)
  }
  if (t - lastPaint > 65) {
    refresh()
    lastPaint = t
  }
  if (!paused) world.draw(sim, dt, started)
  const inside = !world.flying && (view === 1 || view === 3)
  const ear = { ...world.ear(), inside, doors: sim.doors, hour: world.clock.hour }
  const silent = paused || !started
  audio.update(sim, silent, muted, inside, world.trainLocal())
  audio.surroundings(ear, silent || muted)
  audio.prayers(dt, world.clock, silent, muted, ear)
  audio.city(silent, muted, ear)
  requestAnimationFrame(frame)
}
async function init() {
  world = await createWorld(route.from, startTime(), quality)
  audio.setCity(buildCityDescription(world.corridor, world.roads))
  maps = createMapView(world.corridor, world.roads)
  drawStrip()
  refresh()
  await world.prepare(sim)
  bind()
  await stage(100, 'Ready to drive', world.api)
  $('load').remove()
  if (import.meta.env.DEV) {
    import('./editor/sync').then((m) => m.startSync())
    import('./editor/overlay').then((m) => m.mountDevOverlay({ world, sim })).then(() => import('./editor/url-view')).then((m) => m.applyUrlView(world, sim))
  }
  selfDrive()
  requestAnimationFrame(frame)
}
init().catch((err) => {
  console.error(err)
  window.metroFailure(err instanceof Event ? 'A game asset could not be loaded. Please retry.' : err)
})
