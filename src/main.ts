import {stage} from './loading'
import '@fontsource/noto-sans-bengali/bengali-700.css'
import './style.css'
import {
  createElement,
  X,
  ArrowLeft,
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
const CAMERA_NAMES = ['Exterior', 'Driver Cab', 'Roof', 'Passenger']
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
const notchLabel = (n: number) => (n === 0 ? 'Coast' : n === -8 ? 'EB' : n > 0 ? 'P' + n : 'B' + -n)
$('hud').innerHTML = `
<section class="hud-top-left">
  <div class="hud-eyebrow"><span class="hud-dot" id="eyebrowDot"></span><span id="nextLabel">APPROACHING</span><span id="due"></span></div>
  <div class="hud-station"><span id="stop"></span><span class="bn" id="stopBn"></span></div>
  <div class="hud-hairline"><div id="progress"></div></div>
  <div class="hud-dist-row"><span id="distance"></span><span id="ahead"></span></div>
</section>
<div class="hud-top-right">
  <button id="pause" class="hud-esc" title="Menu (Esc)" aria-label="Pause and open menu"><kbd>ESC</kbd>Menu</button>
</div>
<section class="hud-speed" id="speedWrap">
  <strong id="speed"></strong>
  <div class="hud-speed-side">
    <div class="hud-limit-row"><span id="limit"></span><span>MAX</span></div>
    <small>km/h</small>
  </div>
</section>
<div class="hud-center">
  <button id="notice" aria-live="polite"></button>
</div>
<section id="modes" class="main-menu" aria-label="Main menu">
  <div class="mm-top">
    <div class="mm-eyebrow"><span class="hud-dot"></span>MRT Line 6 · Dhaka</div>
    <span class="mm-bn bn">ঢাকা মেট্রো রেল</span>
  </div>
  <h1 class="mm-title">Dhaka<br>Metro</h1>
  <div class="mm-route" id="mmRoute"></div>
  <nav class="mm-links">
    <button id="start" class="mm-link primary" title="Assisted braking (Enter)">Drive</button>
    <button id="challenge" class="mm-link">Timetable</button>
    <button id="route" class="mm-link">Route</button>
    <button id="menuMap" class="mm-link">Line Map</button>
    <button id="menuSettings" class="mm-link">Settings</button>
    <button id="menuControls" class="mm-link">Controls</button>
  </nav>
  <div class="mm-hint"><kbd>Enter</kbd> Drive <span>·</span> <kbd>M</kbd> Map <span>·</span> Drag to look</div>
</section>
<section class="hud-ctrl">
  <div class="hud-notch-read">
    <b id="state"></b>
    <div class="hud-meta"><button id="dir" title="Cycle direction at rest"></button><span>·</span><button id="doors" title="Open / close doors (T)"></button></div>
  </div>
  <div id="segments" aria-label="Master controller">${Array.from({ length: 14 }, (_, i) => {
    const n = i - 8
    return `<button title="${n === -8 ? 'Emergency brake' : n < 0 ? 'Brake ' + -n : n === 0 ? 'Coast' : 'Power ' + n}" data-notch="${n}" class="${n === 0 ? 'zero' : ''}"></button>`
  }).join('')}</div>
</section>
<dialog>
  <div class="dlg-pause" id="pauseShell" hidden>
    <div class="pd-left">
      <small>DHAKA METRO · MRT LINE 6</small>
      <h2 id="pauseTitle">Paused</h2>
      <div class="pd-links">
        <button class="pd-link primary" id="pResume">Resume</button>
        <button class="pd-link" id="pRoute">Route</button>
        <button class="pd-link" id="pMap">Line Map</button>
        <button class="pd-link" id="pTimetable">Timetable Mode</button>
        <button class="pd-link" id="pSettings">Settings &amp; Graphics</button>
        <button class="pd-link" id="pControls">Controls</button>
        <button class="pd-link" id="pRestart">Restart Run</button>
      </div>
    </div>
    <div class="pd-right">
      <button class="pd-row" id="pCam"><span>Camera (C)</span><b id="pCamVal"></b></button>
      <button class="pd-row" id="pAuto"><span>Autopilot (O)</span><b id="pAutoVal"></b></button>
      <button class="pd-row" id="pFly"><span>Free Camera (V)</span><b id="pFlyVal"></b></button>
      <button class="pd-row" id="pSound"><span>Audio</span><b id="pSoundVal"></b></button>
      <button class="pd-row" id="pTime"><span>Time of Day</span><b id="pTimeVal"></b></button>
      <div class="pd-row static"><span>Next Stop</span><b id="pStopVal"></b></div>
    </div>
  </div>
  <div class="dlg-sub" id="subShell">
    <div class="sub-head">
      <div><small id="subEyebrow">DHAKA METRO · MRT LINE 6</small><h2 id="title"></h2></div>
      <div class="sub-head-btns">
        <button id="subBack" class="sub-icon-btn" title="Back to menu" aria-label="Back to menu">${icon(ArrowLeft)}<span>Menu</span></button>
        ${button('close', 'Close (Esc)', X)}
      </div>
    </div>
    <article id="modal"></article>
    <button id="back">Resume</button>
  </div>
</dialog>`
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
  world.toggleFly(sim)
}
const mapState = () => ({ position: sim.position, from: sim.from, to: sim.to, next: sim.next })
// Static HUD nodes only; dialog contents are rebuilt and looked up each time.
const ui = Object.fromEntries(
  [
    'speed',
    'speedWrap',
    'limit',
    'stop',
    'stopBn',
    'nextLabel',
    'eyebrowDot',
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
const label = (id: string, t: string) => {
  const node = ui[id] ?? $(id)
  if (node.textContent !== t) node.textContent = t
}
const distText = (d: number) =>
  Math.abs(d) > 1000
    ? (d / 1000).toFixed(2) + ' km'
    : (Math.abs(d) < 15 ? Math.max(0, d).toFixed(1) : Math.round(d)) + ' m'
function refresh() {
  const n = sim.notch,
    v = Math.round(sim.speed),
    d = sim.distance
  const station = stations[sim.next],
    previous = stations[sim.next - 1].at
  label('speed', String(v))
  label('limit', String(sim.limit))
  label('stop', station.en)
  label('stopBn', station.bn)
  if (inMenu() && world) {
    const stops = route.to - route.from + 1
    label('mmRoute', `${stations[route.from].en} → ${stations[route.to].en} · ${stops} stops · ${timeOfDay(world.clock.hour)}`)
  }
  ui.speedWrap.classList.toggle('over', sim.overspeed)
  const ahead = sim.upcoming
  label(
    'ahead',
    ahead && ahead.distance < 1000
      ? 'Limit ' + ahead.limit + ' in ' + Math.round(ahead.distance / 10) * 10 + ' m'
      : '',
  )
  const tag = sim.berthed ? 'AT PLATFORM' : 'APPROACHING'
  label('nextLabel', auto && !inMenu() ? tag + ' · AUTO' : tag)
  ui.eyebrowDot.classList.toggle('warn', sim.overspeed)
  label('distance', distText(d))
  ui.progress.style.width =
    Math.max(0, Math.min(100, ((sim.position - previous) / (station.at - previous)) * 100)) + '%'
  label('state', notchLabel(n))
  ui.state.className = n > 0 ? 'p' : n < 0 ? 'b' : ''
  for (const el of notches) {
    const k = Number(el.dataset.notch)
    const name = k === 0 ? 'zero' : k < 0 && k >= n ? (n === -8 ? 'eb' : 'brake') : k > 0 && k <= n ? 'power' : ''
    if (el.className !== name) el.className = name
  }
  const dir = ['REV', 'N', 'FWD'][sim.reverser + 1],
    door = sim.doors ? 'OPEN' : 'CLOSED'
  label('dir', dir)
  label('doors', door)
  ui.doors.classList.toggle('open', sim.doors > 0)
  const due = service.due
  const arriving = service.results.find((r) => r.stop === sim.next)
  const countdown = clock(Math.ceil(Math.abs(due)))
  label(
    'due',
    sim.assisted
      ? ''
      : arriving
        ? '· ' + arriving.total + ' / 100'
        : '· ' + (due >= 0 ? 'DUE ' : 'LATE ') + countdown + ' · ' + service.score + ' PTS',
  )
  let msg = sim.message
  let keycap = ''
  if (!msg && started && !inMenu()) {
    const approach = d * sim.reverser
    if (sim.berthed) {
      if (sim.doors) {
        if (sim.dwell) msg = 'Boarding · ' + Math.ceil(sim.dwell) + ' s'
        else {
          msg = 'Close doors'
          keycap = 'T'
        }
      } else {
        msg = 'Open doors'
        keycap = 'T'
      }
    } else if (sim.overspeed) {
      msg = 'Overspeed · Apply brakes'
      keycap = 'D'
    } else if (d < -6 && sim.reverser !== -1) {
      msg = sim.speed ? 'Stop and reverse to marker' : 'Select reverse'
      keycap = sim.speed ? '' : 'S'
    } else if (!sim.speed && sim.reverser === 1 && n <= 0) {
      msg = 'Apply power'
      keycap = 'A'
    } else if (
      sim.assisted &&
      sim.notch === -5 &&
      approach >= 0 &&
      Math.abs(approach - sim.brakingDistance) < 6
    ) {
      msg = 'Hold B5 · Stop at marker'
    } else if (sim.assisted && approach > 0 && sim.speed > 2 && approach < sim.brakingDistance + 65) {
      const gap = approach - sim.brakingDistance
      if (gap > 5) {
        msg = 'Brake in ' + Math.round(gap) + ' m'
        keycap = 'B'
      } else if (gap < -5) {
        msg = 'Increase braking · Aim ±6 m'
        keycap = 'D'
      } else if (n === -5) {
        msg = 'Hold B5 · Stop at marker'
      } else {
        msg = 'Station brake'
        keycap = 'B'
      }
    }
  }
  const html = msg ? (keycap ? `<kbd>${keycap}</kbd>` : '') + `<span>${msg}</span>` : ''
  if (ui.notice.innerHTML !== html) ui.notice.innerHTML = html
  ui.notice.classList.toggle('warn', sim.overspeed && !sim.berthed)
  const action = keycap ? keycap.toLowerCase() : ''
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
  started = false
  paused = false
  change(0)
  dialog.close()
  document.body.classList.remove('moving')
  refresh()
}
function syncPausePanel() {
  label('pCamVal', CAMERA_NAMES[view] ?? 'Exterior')
  label('pAutoVal', auto ? 'On' : 'Off')
  $('pAutoVal').className = auto ? 'on' : ''
  label('pFlyVal', world.flying ? 'Active' : 'Off')
  $('pFlyVal').className = world.flying ? 'on' : ''
  label('pSoundVal', muted ? 'Muted' : 'On')
  $('pSoundVal').className = muted ? '' : 'on'
  label('pTimeVal', timeOfDay(world.clock.hour) + ' · ' + (world.clock.frozen ? 'Freeze' : world.clock.speed + '×'))
  label('pStopVal', stations[sim.next].en + ' · ' + distText(sim.distance))
  label('pTimetable', sim.assisted ? 'Timetable Mode' : 'Practice Mode')
  label('pResume', started ? 'Resume' : 'Continue')
}
function show(title: string) {
  paused = true
  audio.horn(false)
  // At once: a hidden tab draws no more frames.
  audio.hush()
  const isPause = title === 'Paused'
  dialog.classList.toggle('pause-mode', isPause)
  dialog.classList.toggle('wide', title === 'Map')
  $('pauseShell').hidden = !isPause
  $('subShell').hidden = isPause
  document.body.classList.remove('immersive')
  if (isPause) {
    syncPausePanel()
    if (!dialog.open) dialog.showModal()
    return
  }
  label('title', title)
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
  }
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
  const showBack = title !== 'Run complete' && !inMenu()
  $('subBack').hidden = !showBack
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
    setAuto(false)
    sim.assisted = true
    begin()
    refresh()
  }
  $('challenge').onclick = () => show('Timetable')
  $('route').onclick = () => show('Route')
  $('menuMap').onclick = () => show('Map')
  $('menuSettings').onclick = () => show('Settings')
  $('menuControls').onclick = () => show('Controls')
  $('pause').onclick = () => show('Paused')
  $('pResume').onclick = resume
  $('pRoute').onclick = () => show('Route')
  $('pMap').onclick = () => show('Map')
  $('pTimetable').onclick = () => {
    if (sim.assisted) show('Timetable')
    else {
      reset()
      sim.assisted = true
      begin()
      refresh()
    }
  }
  $('pSettings').onclick = () => show('Settings')
  $('pControls').onclick = () => show('Controls')
  $('pRestart').onclick = reset
  $('pCam').onclick = () => {
    change((view + 1) % 4)
    syncPausePanel()
  }
  $('pAuto').onclick = () => {
    setAuto(!auto)
    syncPausePanel()
    refresh()
  }
  $('pFly').onclick = () => {
    resume()
    toggleFly()
  }
  $('pSound').onclick = () => {
    audio.start()
    muted = !muted
    syncPausePanel()
  }
  $('pTime').onclick = () => show('Settings')
  $('subBack').onclick = () => show('Paused')
  $('close').onclick = $('back').onclick = resume
  dialog.oncancel = (e) => {
    e.preventDefault()
    resume()
  }
  $('doors').onclick = () => drive('t')
  $('dir').onclick = () => {
    begin()
    sim.setReverser(sim.reverser === -1 ? 1 : sim.reverser - 1)
    refresh()
  }
  notches.forEach(
    (el) =>
      (el.onclick = () => {
        setAuto(false)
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
    if (k === 'enter' && inMenu()) {
      $('start').click()
      return
    }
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
  refresh()
  await world.prepare(sim)
  bind()
  await stage(100, 'Ready to drive', world.api)
  const loadEl = $('load')
  if (import.meta.env.DEV) {
    import('./editor/sync').then((m) => m.startSync())
    import('./editor/overlay').then((m) => m.mountDevOverlay({ world, sim })).then(() => import('./editor/url-view')).then((m) => m.applyUrlView(world, sim))
  }
  selfDrive()
  refresh()
  requestAnimationFrame(frame)
  loadEl.classList.add('fade-out')
  setTimeout(() => loadEl.remove(), 480)
}
init().catch((err) => {
  console.error(err)
  window.metroFailure(err instanceof Event ? 'A game asset could not be loaded. Please retry.' : err)
})
