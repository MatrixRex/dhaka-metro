# Post-processing notes

See PLAN.md for the chain and the reasons.

## Cost

GTX 1080 Ti, Karwan Bazar, 15:30, 1920x1080, GPU time per frame from timer queries, on a
machine that was also running other GPU jobs:

| Quality | Before | After |
|---|---|---|
| Low | 4.8-6.1 ms | 5.2-6.4 ms |
| Balanced | 5.5-7.1 ms | 7.3-8.6 ms |
| High | 6.6-7.8 ms | 8.9-9.0 ms |

`tests/perf.mjs` with vsync: 13.3 ms at p50 before and after in every view, same render
scale. About 27 more draw calls. The offline HTML grew by about 395 kB.

To time frames yourself: a parked game redraws nothing, so force redraws first (see
`tests/perf.mjs`).

## Things to know when changing the look

- Any material that should show "these exact colours" must go through
  `displayReferred` (`agx.ts`) or a colour from `agxInverse`, not `toneMapped: false`:
  nothing in the scene is tone mapped any more.
- Lit things bloom by being brighter than white. `post.lamp(material, day, night)` does that
  for plain lamp materials.
- A new train material is kept sharp by `post.dressTrain`. A material the world also uses
  must be passed as its `shared` argument (as `steel` is).
- A new opaque material must not write an alpha above 1.
- Anything see-through now blends in linear light and may need its strength adjusted, as the
  haze ring and the glass did.

## Known limits

- Auto exposure is not done (see PLAN.md).
- On Windows the console shows one D3D compiler warning, X3595, from the denoise shader of
  `n8ao`. It is harmless; the X4122 and X4008 warnings were there before.
- The free camera has no motion blur.
- A lamp just off the screen cannot be tested for cover, so its streak may show faintly.
- Saturated button colours are a little less vivid than before: AgX cannot show them that
  bright.
- The thin dashed vertical line in the clear sky at some headings is the panorama's seam and
  is there without this chain too.
