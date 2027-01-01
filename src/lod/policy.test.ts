import assert from 'node:assert/strict'
import test from 'node:test'
import {
  LOD_CONFIG,
  LOD_QUALITY,
  createFadeState,
  fadeDitherPair,
  fadeProgress,
  getActiveProfile,
  getActiveQuality,
  logicalProjScale,
  lodStepRatios,
  pickDistanceLod,
  pickScreenPxLod,
  pickThresholdsLod,
  resolveClassRule,
  scaleStreamWindow,
  screenPx,
  setActiveQuality,
  shouldSkipLod0,
  stepFade,
} from './index.ts'

test('merged LOD config and quality profiles load cleanly', () => {
  assert.deepEqual(Object.keys(LOD_CONFIG.classes).sort(), ['detail', 'large', 'medium', 'small'])
  assert.ok(LOD_CONFIG.fade.duration > 0)
  assert.ok(LOD_CONFIG.overrides.buildings.far.length === 3)
  assert.ok(LOD_CONFIG.overrides.roads.near.length === 3)
  assert.ok(LOD_CONFIG.overrides.viaduct.stream.length === 3)
  assert.ok(LOD_CONFIG.overrides.trees.mango.near > LOD_CONFIG.overrides.trees.mango.mid)
  assert.equal(LOD_QUALITY.Low.skipLod0.buildings, true)
  assert.equal(LOD_QUALITY.Low.skipLod0.trees, true)
  assert.equal(LOD_QUALITY.Balanced.distanceScale, 1)
  assert.equal(LOD_QUALITY.Auto.distanceScale, LOD_QUALITY.Balanced.distanceScale)
})

test('resolveClassRule applies quality multipliers and shadow ceilings', () => {
  const low = resolveClassRule('medium', LOD_QUALITY.Low)
  const bal = resolveClassRule('medium', LOD_QUALITY.Balanced)
  const high = resolveClassRule('medium', LOD_QUALITY.High)

  assert.ok(low.switch[0] < bal.switch[0])
  assert.ok(high.switch[0] > bal.switch[0])
  assert.ok(low.cull! < bal.cull!)
  assert.ok(high.cull! > bal.cull!)
  assert.equal(low.shadowMaxLod, 0)
  assert.equal(high.shadowMaxLod, 1) // capped by medium class shadowMaxLod

  assert.equal(shouldSkipLod0('small', LOD_QUALITY.Low), true)
  assert.equal(shouldSkipLod0('small', LOD_QUALITY.Balanced), false)
  assert.equal(resolveClassRule('small', LOD_QUALITY.Low).minLod, 1)
  assert.equal(resolveClassRule('large', LOD_QUALITY.Low).minLod, 0)
})

test('pickThresholdsLod respects hysteresis, culling, and minLod', () => {
  // First evaluation has no dead band
  assert.deepEqual(pickThresholdsLod(149, -1, [150, 500], 0.1, 3), { level: 0, culled: false })
  assert.deepEqual(pickThresholdsLod(150, -1, [150, 500], 0.1, 3), { level: 1, culled: false })
  assert.deepEqual(pickThresholdsLod(500, -1, [150, 500], 0.1, 3), { level: 2, culled: false })

  // Staying inside +-5% hysteresis band does not flip back
  assert.equal(pickThresholdsLod(155, 0, [150, 500], 0.1, 3).level, 0)
  assert.equal(pickThresholdsLod(158, 0, [150, 500], 0.1, 3).level, 1)
  assert.equal(pickThresholdsLod(145, 1, [150, 500], 0.1, 3).level, 1)
  assert.equal(pickThresholdsLod(141, 1, [150, 500], 0.1, 3).level, 0)

  // Culling with hysteresis
  assert.deepEqual(pickThresholdsLod(104, 1, [30], 0.1, 2, 0, 100), { level: 1, culled: false })
  assert.deepEqual(pickThresholdsLod(106, 1, [30], 0.1, 2, 0, 100), { level: -1, culled: true })
  assert.deepEqual(pickThresholdsLod(96, -1, [30], 0.1, 2, 0, 100), { level: -1, culled: true })
  assert.deepEqual(pickThresholdsLod(94, -1, [30], 0.1, 2, 0, 100), { level: 1, culled: false })

  // minLod skips LOD0
  assert.equal(pickThresholdsLod(5, -1, [30], 0.1, 2, 1, 100).level, 1)
  assert.equal(pickDistanceLod(5, -1, 'small', 2, LOD_QUALITY.Low).level, 1)
})

test('screen-space helpers stay independent of lowered render scale', () => {
  const s720 = logicalProjScale(Math.PI / 3, 720)
  const px = screenPx(10, 50, s720, true)
  assert.ok(px > 0)

  // Low pxScale (1.5) switches coarser sooner than Balanced (1.0)
  const balLod = pickScreenPxLod(350, -1, [300, 90], 0.1, LOD_QUALITY.Balanced)
  const lowLod = pickScreenPxLod(350, -1, [300, 90], 0.1, LOD_QUALITY.Low)
  assert.equal(balLod, 0)
  assert.equal(lowLod, 1)

  // High pxScale (0.75) keeps higher detail longer than Balanced
  assert.equal(pickScreenPxLod(250, -1, [300, 90], 0.1, LOD_QUALITY.High), 0)
  assert.equal(pickScreenPxLod(250, -1, [300, 90], 0.1, LOD_QUALITY.Balanced), 1)
})

test('scaleStreamWindow scales distances and preserves minimum keep slack', () => {
  const lowWin = scaleStreamWindow([100, 200, 30], LOD_QUALITY.Low, 50)
  assert.equal(lowWin[0], Math.round(100 * LOD_QUALITY.Low.distanceScale))
  assert.equal(lowWin[1], Math.round(200 * LOD_QUALITY.Low.distanceScale))
  assert.equal(lowWin[2], 50)

  const highWin = scaleStreamWindow([100, 200, 100], LOD_QUALITY.High, 50)
  assert.equal(highWin[0], Math.round(100 * LOD_QUALITY.High.distanceScale))
  assert.equal(highWin[1], Math.round(200 * LOD_QUALITY.High.distanceScale))
  assert.equal(highWin[2], Math.round(100 * LOD_QUALITY.High.distanceScale))
})

test('timer-based fade completes to a single mesh even if camera stops moving', () => {
  const state = createFadeState(-2)

  // First assignment snaps immediately (no initial fade-in)
  assert.equal(stepFade(state, 0, 0.016, 0.3), false)
  assert.equal(state.active, false)
  assert.deepEqual(fadeDitherPair(state), {
    primary: 0,
    secondary: null,
    primaryFade: 0,
    secondaryFade: 0,
  })

  // Crossing into LOD1 starts a timed cross-fade
  assert.equal(stepFade(state, 1, 0.05, 0.3), true)
  assert.equal(state.active, true)
  const midPair = fadeDitherPair(state)
  assert.equal(midPair.primary, 0)
  assert.equal(midPair.secondary, 1)
  assert.ok(midPair.primaryFade > 0 && midPair.primaryFade < 1)
  assert.equal(midPair.secondaryFade, -midPair.primaryFade)

  // Camera stays stopped; time keeps advancing and MUST finish on a single mesh
  assert.equal(stepFade(state, 1, 0.15, 0.3), true)
  assert.ok(fadeProgress(state) > 0.5 && fadeProgress(state) < 1)
  assert.equal(stepFade(state, 1, 0.15, 0.3), false)
  assert.equal(state.active, false)
  assert.deepEqual(fadeDitherPair(state), {
    primary: 1,
    secondary: null,
    primaryFade: 0,
    secondaryFade: 0,
  })

  // Forced snap (e.g. quality change) completes instantly
  assert.equal(stepFade(state, 2, 0.016, 0.3, true), false)
  assert.equal(state.active, false)
  assert.equal(state.to, 2)
})

test('active quality state updates and lodStepRatios reports step-down fractions', () => {
  const prev = getActiveQuality()
  setActiveQuality('Low')
  assert.equal(getActiveQuality(), 'Low')
  assert.equal(getActiveProfile().distanceScale, LOD_QUALITY.Low.distanceScale)
  setActiveQuality(prev)

  const ratios = lodStepRatios([1000, 350, 105])
  assert.deepEqual(ratios, [0.35, 0.3])
})
