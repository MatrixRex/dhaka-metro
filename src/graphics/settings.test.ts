import test from 'node:test'
import assert from 'node:assert/strict'
import {
  detectGpuTier,
  horizonSpec,
  presetForTier,
  sanitizeSettings,
  tuneAutoSettings,
  PRESET_SETTINGS,
} from './settings.ts'

test('detectGpuTier classifies integrated, discrete, and unknown GPUs', () => {
  assert.equal(detectGpuTier('ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001636) Direct3D11)'), 'igpu')
  assert.equal(detectGpuTier('Intel(R) UHD Graphics 620'), 'igpu')
  assert.equal(detectGpuTier('Intel(R) Iris(R) Xe Graphics'), 'igpu')
  assert.equal(detectGpuTier('Google SwiftShader'), 'igpu')
  assert.equal(detectGpuTier('ANGLE (NVIDIA, NVIDIA GeForce GTX 1080 Ti Direct3D11)'), 'high')
  assert.equal(detectGpuTier('NVIDIA GeForce RTX 3060'), 'high')
  assert.equal(detectGpuTier('Adapter details unavailable'), 'balanced')
})

test('tuneAutoSettings drops expensive features before resolution scale', () => {
  const start = { ...PRESET_SETTINGS.Balanced }
  const s1 = tuneAutoSettings(start, 45)!
  assert.equal(s1.ao, 'off')
  assert.equal(s1.scale, start.scale)

  const s2 = tuneAutoSettings(s1, 45)!
  assert.equal(s2.aa, 'fxaa')

  const s3 = tuneAutoSettings(s2, 45)!
  assert.equal(s3.horizon, 'ray35')

  const s4 = tuneAutoSettings(s3, 45)!
  assert.equal(s4.horizon, 'off')
})

test('tuneAutoSettings steps up resolution when frame time has headroom', () => {
  const start = presetForTier('igpu')
  const up = tuneAutoSettings(start, 11)!
  assert.ok(up.scale > start.scale)
})

test('sanitizeSettings clamps invalid values cleanly', () => {
  const s = sanitizeSettings({ aa: 'bogus' as any, scale: 0.1, cabCctv: false }, PRESET_SETTINGS.Balanced)
  assert.equal(s.aa, PRESET_SETTINGS.Balanced.aa)
  assert.equal(s.scale, 0.55)
  assert.equal(s.cabCctv, false)
  assert.equal(PRESET_SETTINGS.Low.cabCctv, false)
  assert.equal(PRESET_SETTINGS.Balanced.cabCctv, true)
  assert.deepEqual(horizonSpec('ray35'), { mode: 'raycast', scale: 0.35 })
  assert.deepEqual(horizonSpec('off'), { mode: 'off', scale: 0.5 })
})
