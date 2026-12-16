// Download the raw OpenStreetMap data into .cache/osm/. Cached files are kept;
// delete them to refetch. Set OVERPASS_URL to prefer another server.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

const endpoints = [
  process.env.OVERPASS_URL,
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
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
          body: new URLSearchParams({ data: '[out:json][timeout:90];' + query }),
          signal: AbortSignal.timeout(120000),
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

mkdirSync('.cache/osm', { recursive: true })
for (const [name, query] of Object.entries(queries)) {
  const path = '.cache/osm/' + name + '.json'
  if (existsSync(path)) {
    console.log(path, 'cached')
    continue
  }
  const json = await overpass(query)
  writeFileSync(path, JSON.stringify(json))
  console.log(path, json.elements.length, 'elements')
}
