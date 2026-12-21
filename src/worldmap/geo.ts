// Geographic helpers of the World Map editor. The map data lives in a local tangent plane around
// ORIGIN: x east, z south, metres. perLat and perLon are copied from scripts/osm/build.mjs, which
// baked that data, so a point projects to the same place here as it did there.

export const ORIGIN_LAT = 23.78195
export const ORIGIN_LON = 90.38343

const phi = (ORIGIN_LAT * Math.PI) / 180
export const perLat = 111132.92 - 559.82 * Math.cos(2 * phi) + 1.175 * Math.cos(4 * phi)
export const perLon = 111412.84 * Math.cos(phi) - 93.5 * Math.cos(3 * phi)

/** Local metres to latitude and longitude in degrees. */
export function toLatLon(x: number, z: number): { lat: number; lon: number } {
  return { lat: ORIGIN_LAT - z / perLat, lon: ORIGIN_LON + x / perLon }
}

/** Latitude and longitude in degrees to local metres. */
export function fromLatLon(lat: number, lon: number): { x: number; z: number } {
  return { x: (lon - ORIGIN_LON) * perLon, z: (ORIGIN_LAT - lat) * perLat }
}

const MAX_LAT = 85.0511287798066

/** Web Mercator tile (XYZ scheme) containing a point, fractional so the caller can floor it. */
export function tileXY(lat: number, lon: number, z: number): { x: number; y: number } {
  const n = 2 ** z
  const clamped = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat))
  const rad = (clamped * Math.PI) / 180
  return {
    x: ((lon + 180) / 360) * n,
    y: ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n,
  }
}

/** Latitude and longitude of a tile's north-west corner (fractional tile coordinates allowed). */
export function tileCorner(z: number, x: number, y: number): { lat: number; lon: number } {
  const n = 2 ** z
  return {
    lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI,
    lon: (x / n) * 360 - 180,
  }
}

/**
 * A tile's rectangle in local metres. The local plane is linear in latitude and longitude and a
 * Web Mercator tile is a latitude/longitude rectangle, so the tile is an exact axis-aligned
 * rectangle here (the only error is the plane's own, the same as the map data's).
 */
export function tileRectENU(z: number, x: number, y: number): { x0: number; z0: number; x1: number; z1: number } {
  const nw = tileCorner(z, x, y)
  const se = tileCorner(z, x + 1, y + 1)
  const a = fromLatLon(nw.lat, nw.lon)
  const b = fromLatLon(se.lat, se.lon)
  return { x0: a.x, z0: a.z, x1: b.x, z1: b.z }
}
