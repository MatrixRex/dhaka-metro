// Download the raw OpenStreetMap data into .cache/osm/. Cached files are kept;
// delete them to refetch. Set OVERPASS_URL to prefer another server.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

const endpoints = [
  process.env.OVERPASS_URL,
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
].filter(Boolean)
const queries = {
  line6: 'relation(15060935);(._;>;);out body;',
  // The Motijheel approach and stub beyond the relation's last way.
  extension: 'way(id:671984898,1184216723,1184216724);(._;>;);out body;',
}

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

// The corridor beside the line, one box per 2 km of track with 400 m of margin. The track
// comes from the generated route, so run build.mjs once before fetching these.
function corridor() {
  if (!existsSync('src/route/line6.data.ts')) return {}
  const text = readFileSync('src/route/line6.data.ts', 'utf8')
  const [, lat, lon] = text.match(/origin: \[([\d.]+), ([\d.]+)\]/).map(Number)
  const bytes = Buffer.from(text.match(/xz: '([^']+)'/)[1], 'base64')
  const xz = new Float32Array(Uint8Array.from(bytes).buffer)
  const perLat = 110750,
    perLon = 111320 * Math.cos((lat * Math.PI) / 180),
    pad = 400,
    samples = 400 // 2 km of 5 m steps
  const out = {}
  for (let i = 0; i * samples < xz.length / 2; i++) {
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
    const roads =
      'trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|footway|pedestrian' +
      '|trunk_link|primary_link|secondary_link|tertiary_link'
    const query =
      '(way["building"];relation["building"];way["highway"~"^(' +
      roads +
      ')$"];way["natural"="water"];relation["natural"="water"];way["waterway"="riverbank"];' +
      'way["leisure"~"^(park|garden|pitch|playground)$"];relation["leisure"~"^(park|garden)$"];' +
      'way["landuse"];relation["landuse"];node["natural"="tree"];);out geom;'
    out['corridor-' + String(i).padStart(2, '0')] = query.replaceAll('];', '](' + box + ');')
  }
  return out
}

mkdirSync('.cache/osm', { recursive: true })
for (const [name, query] of Object.entries({ ...queries, ...corridor() })) {
  const path = '.cache/osm/' + name + '.json'
  if (existsSync(path)) {
    console.log(path, 'cached')
    continue
  }
  // Cached segment by segment, so a rerun only asks for the ones that failed.
  try {
    const json = await overpass(query)
    writeFileSync(path, JSON.stringify(json))
    console.log(path, json.elements.length, 'elements')
  } catch (e) {
    console.error(path, e.message)
    process.exitCode = 1
  }
}
