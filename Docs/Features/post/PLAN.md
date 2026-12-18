# Post-processing

Visuals first: motion blur, bloom, glare, a colour grade and ambient occlusion. Tuning for
speed comes later.

## Libraries

`postprocessing` 6.39.6 (composer, mipmap bloom, AgX tone mapping, vignette, SMAA) and
`n8ao` 2.1.2 (ambient occlusion). Licences are in `public/licenses/`.

## The chain (`src/post.ts`)

1. `ScenePass` (`scenepass.ts`): the scene in linear light, half float, with MSAA, into a
   target of its own, resolved once and copied (colour and depth) into the chain's plain
   buffers.
2. `N8AOPostPass`: ambient occlusion, faded out on bright pixels and by fog.
3. `MotionBlurPass`: blur from the train's own movement and the depth buffer.
4. `GlarePass`: stars and streaks on the sun, headlamps and station tubes (`glare.ts`).
5. One `EffectPass`: bloom (`bloom.ts`), AgX, grade (`grade.ts`), vignette, dither.
6. `SMAAEffect`, on High only.

| Level | MSAA | Occlusion | Blur samples | Bloom levels | SMAA | Blur by default |
|---|---|---|---|---|---|---|
| Low | 2 | off | 8 | 5 | no | off |
| Balanced, Auto | 4 | half resolution | 12 | 7 | no | low |
| High | 4 | full resolution | 20 | 8 | yes | low |

With reduced motion, blur is off unless the player turns it on. The choice is in
Settings (Off, Low, High) and is remembered.

## Decisions

- **One tone mapping, at the end.** Anything given as "the colour on screen" (fog, the drawn
  sky, cab screens, signs, lit strips) is turned into the light that AgX shows as that
  colour (`agx.ts`).
- **The chain's buffers are not multisampled.** `EffectComposer`'s own `multisampling`
  made every later pass resolve again; with a stencil buffer that cost over 20 ms a frame
  on Windows (ANGLE resolves stencil slowly).
- **Fog** is now mixed before tone mapping, which looks far hazier, the more so the darker
  the surface is against the haze. The factor is bent by a power that depends on that ratio,
  fitted against AgX (`agx.ts`). The see-through haze ring round the horizon gets a fixed
  power.
- **Glass** blended in linear light turned milky over dark views; faint tints are thinned
  in the glass shader (`renderer.ts`).
- **Motion blur** uses speed and heading, not the camera's movement. Looking around, orbiting,
  the 1 km origin rebase and view switches cannot smear. The free camera has no blur.
- **The sharp train** writes an alpha of 2 (nothing else goes above 1). Glass blended over
  it stays above the threshold, so the interior behind a partition stays sharp while the
  view through a window blurs.
- **Glare** is drawn as sprites into the HDR picture, hidden by nine depth taps.
- **Auto exposure is not done.** Exposure still comes from the clock through
  `renderer.toneMappingExposure`, and every compensation reads that uniform, so an automatic
  value can replace the clock's in one place. The fog colour is computed from the exposure on
  the CPU (`post.setLight`), so it must then be updated with the same value.
