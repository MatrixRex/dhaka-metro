// Download only the highways of the corridor into .cache/osm-roads/, for roads-bake.mjs.
// Same boxes as fetch.mjs. Cached files are kept; delete them to refetch.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

const endpoints = [
  process.env.OVERPASS_URL,
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
].filter(Boolean)

async function overpass(query) {
  for (let attempt = 0; attempt < 4; attempt++) {
    for (const url of endpoints) {
      await sleep(5000 * (attempt + 1))
      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'User-Agent': 'dhaka-metro-bake/1.0' },
          body: new URLSearchParams({ data: '[out:json][timeout:180];' + query }),
          signal: AbortSignal.timeout(200000),
        })
        if (!response.ok) throw new Error('HTTP ' + response.status)
        const json = await response.json()
        if (!json.elements?.length || json.remark) throw new Error(json.remark || 'Empty result')
        return json
      } catch (e) {
        console.warn(url, e.message)
      }
    }
  }
  throw new Error('Every Overpass server failed')
}

const text = readFileSync('src/route/line6.data.ts', 'utf8')
const [, lat, lon] = text.match(/origin: \[([\d.]+), ([\d.]+)\]/).map(Number)
const bytes = Buffer.from(text.match(/xz: '([^']+)'/)[1], 'base64')
const xz = new Float32Array(Uint8Array.from(bytes).buffer)
const perLat = 110750,
  perLon = 111320 * Math.cos((lat * Math.PI) / 180),
  pad = 400,
  samples = 400 // 2 km of 5 m steps
const roads =
  'motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|footway|pedestrian' +
  '|road|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link'

mkdirSync('.cache/osm-roads', { recursive: true })
for (let i = 0; i * samples < xz.length / 2; i++) {
  const path = '.cache/osm-roads/corridor-' + String(i).padStart(2, '0') + '.json'
  if (existsSync(path)) {
    console.log(path, 'cached')
    continue
  }
  const x = [],
    z = []
  for (let k = i * samples; k <= Math.min(xz.length / 2 - 1, (i + 1) * samples); k++) {
    x.push(xz[k * 2])
    z.push(xz[k * 2 + 1])
  }
  const box = [
    lat - (Math.max(...z) + pad) / perLat,
    lon + (Math.min(...x) - pad) / perLon,
    lat - (Math.min(...z) - pad) / perLat,
    lon + (Math.max(...x) + pad) / perLon,
  ]
    .map((v) => v.toFixed(5))
    .join(',')
  try {
    const json = await overpass('way["highway"~"^(' + roads + ')$"](' + box + ');out geom;')
    writeFileSync(path, JSON.stringify(json))
    console.log(path, json.elements.length, 'elements')
  } catch (e) {
    console.error(path, e.message)
    process.exitCode = 1
  }
}
