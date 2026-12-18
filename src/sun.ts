// Where the sun and moon are over Dhaka, in world axes: x east, y up, z south.
export type Vec3 = [number, number, number]

const RAD = Math.PI / 180
const LATITUDE = 23.78 * RAD
// Mid April to late August: sunrise about 05:42, sunset about 18:18.
const DECLINATION = 10 * RAD

function direction(hourAngle: number, declination: number): Vec3 {
  const sinDec = Math.sin(declination),
    cosDec = Math.cos(declination),
    sinLat = Math.sin(LATITUDE),
    cosLat = Math.cos(LATITUDE),
    cosH = Math.cos(hourAngle)
  const east = -cosDec * Math.sin(hourAngle)
  const north = sinDec * cosLat - cosDec * cosH * sinLat
  const up = sinDec * sinLat + cosDec * cosLat * cosH
  return [east, up, -north]
}

export const sunDir = (hour: number) => direction((hour - 12) * 15 * RAD, DECLINATION)

/** The moon is taken to be always full, opposite the sun. */
export const moonDir = (hour: number) => direction((hour - 12) * 15 * RAD + Math.PI, -DECLINATION)

export const elevationDeg = (dir: Vec3) => Math.asin(Math.max(-1, Math.min(1, dir[1]))) / RAD
