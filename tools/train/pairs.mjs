// Non-stock references only. Study views use detail crops where the actual
// platform edge hides the lower half of the train.
import { execFileSync } from 'node:child_process'
const root = 'Docs/Features/train'
const out = root + '/previews/pass3/'
const cab = 'exterior/side-cab-end-bogie.png'
const side = 'exterior/side-full-car-station.png'
const roof = 'web/Metro-at-Agargaon-metro-station-Platform34.jpg'
const depot = 'web/Metro-rail-dhaka.jpg'
const day = 'exterior/front-three-quarter-day.png'
const night = 'exterior/front-night-station.jpg'
for (const [name, photo, crop] of [
  ['trackside', cab, '620x330+0+602'],
  ['bogie', cab, '573x283+0+645'],
  ['platform', side, '629x332+114+249'],
  ['equipment', side, '374x162+0+452'],
  ['roof', roof, '1180x354+282+12'],
  ['hvac', depot, '990x457+930+344'],
  ['panto', roof, '562x259+1039+0'],
  ['gangway', roof, '396x577+987+36'],
  ['outside', roof, '396x577+987+36'],
  ['day', day],
  ['night', night],
  ['game-night', night],
  ['tail', night],
]) {
  execFileSync('magick', [
    '(',
    root + '/refs/' + photo,
    ...(crop ? ['-crop', crop, '+repage'] : []),
    '-resize',
    '880x680',
    ')',
    '(',
    out + name + '.jpg',
    '-resize',
    '1140x680',
    ')',
    '-background',
    '#171c21',
    '-gravity',
    'center',
    '-bordercolor',
    '#171c21',
    '-border',
    '6x6',
    '+append',
    '-quality',
    '94',
    out + 'pair-' + name + '.jpg',
  ])
}
for (const name of ['game-night', 'roof', 'dusk']) {
  execFileSync('magick', [
    root + '/previews/revision/' + name + '.jpg',
    out + name + '.jpg',
    '-resize',
    '1060x660',
    '+append',
    '-quality',
    '94',
    out + 'change-' + name + '.jpg',
  ])
}
