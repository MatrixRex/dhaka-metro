import * as T from 'three'
import { displayReferred } from './agx'
import { attachHotCompile } from './editor/shader-hot'
import { registerLiveHandler } from './editor/live'
import { night } from './nightlight'
import { reflectionConfig } from './reflections/shared'
import type { cabCameras } from './cab-cctv'

const uniforms = {
  uCabNight: night.uLamps,
  uDeskLight: { value: reflectionConfig.deskLight },
  uLcdGrid: { value: reflectionConfig.lcdGrid },
  uLcdGlass: { value: reflectionConfig.lcdGlass },
  uBacklight: { value: reflectionConfig.lcdBacklight },
}
registerLiveHandler('reflections', (p) => {
  uniforms.uDeskLight.value = p.deskLight
  uniforms.uLcdGrid.value = p.lcdGrid
  uniforms.uLcdGlass.value = p.lcdGlass
  uniforms.uBacklight.value = p.lcdBacklight
})

// Two pools from the lamps under the monitor brow. Restrict this light to the
// instrument desk. The existing train and station fill still light the rest of the cab.
export function deskLighting(m: T.MeshStandardMaterial, pivot: T.Vector3) {
  const label = m.name === 'CabPrint'
  attachHotCompile('cab', m, 'task-light-' + m.name + '-' + pivot.toArray().join(','), (shader) => {
    Object.assign(shader.uniforms, uniforms, { uPivot: { value: pivot } })
    shader.vertexShader =
      'uniform vec3 uPivot; varying vec3 vDesk;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvDesk = position + uPivot;',
      )
    shader.fragmentShader =
      'varying vec3 vDesk; uniform float uCabNight, uDeskLight;\n' +
      shader.fragmentShader.replace(
        '#include <lights_fragment_end>',
        `
        #include <lights_fragment_end>
        vec3 delta = vec3(abs(vDesk.x + .37) - .39, vDesk.y - 2.09, vDesk.z - .862);
        vec3 falloff = delta * vec3(2.7, 3.4, 4.6);
        float task = exp(-dot(falloff, falloff));
        vec3 up = mat3(viewMatrix) * vec3(0., 1., 0.);
        float facing = .36 + .64 * max(0., dot(normal, up));
        vec3 warm = uCabNight * uDeskLight * task * vec3(1., .87, .71);
        // White ceiling and floor bounce keeps the dark console readable in hard sun.
        reflectedLight.indirectDiffuse += (1. - uCabNight) * .16 * facing * diffuseColor.rgb;
        // Screen light spilling onto the bezel lips and the deck under them.
        vec3 d = vDesk - vec3(-.365, 2.19, .549);
        float sv = d.y*.883 - d.z*.469, sw = d.y*.469 + d.z*.883;
        float front = smoothstep(-.01, .015, sw) * exp(-max(0., sw - .02)*22.);
        vec3 spill = vec3(0.);
        for (int i = 0; i < 3; i++) {
          vec2 q = max(abs(vec2(d.x - (float(i)-1.)*.417, sv)) - vec2(.175, .131), 0.);
          vec3 tint = i == 0 ? vec3(.5,.55,.6) : i == 1 ? vec3(.2,.62,.82) : vec3(.55,.55,.35);
          spill += tint * exp(-length(q)*48.) * front;
        }
        reflectedLight.indirectDiffuse += spill * mix(.016, .05, uCabNight);
        reflectedLight.indirectDiffuse += warm * facing * diffuseColor.rgb * ${label ? '0.82' : '0.65'};
        reflectedLight.indirectSpecular += warm * facing * material.specularColor * .115;
      `,
      )
  })
}

const panel = /* glsl */ `
  #include <map_fragment>
  vec2 atlas = vMapUv * vec2(1536.,448.);
  bool radio = atlas.y >= 384. && atlas.x > 1100.;
  vec2 st = radio ? (atlas-vec2(1152.,385.))/vec2(146.,62.) : vec2(fract(atlas.x/512.),atlas.y/384.);
  vec2 pixel = st * (radio ? vec2(96.,40.) : vec2(384.,288.));
  vec2 footprint = fwidth(pixel);
  if (radio || atlas.y < 384.) {
    vec3 rgb = diffuseColor.rgb;
    if (atlas.x < 512.) {
      // Camera id in the target (L, R, car L2, car R3) and position inside that tile.
      float id = -1.;
      vec2 at = vec2(0.);
      if (uArrival > .5) {
        // The platform-side camera is the large picture: 1 is on the left, 2 on the right.
        float big = uArrival > 1.5 ? 1. : 0.;
        if (atlas.y > 36. && atlas.y < 252. && atlas.x > 6. && atlas.x < 506.) {
          id = big;
          at = vec2(atlas.x/512., .16 + .7*(atlas.y-32.)/224.);
        } else if (atlas.y > 280. && atlas.x > 1.) {
          float k = min(2., floor(atlas.x/171.));
          id = big > .5 && k < .5 ? 0. : k + 1.;
          at = vec2(fract(atlas.x/171.), (atlas.y-280.)/104.);
          if (at.x > .99 || at.x < .006) id = -1.;
        }
      } else {
        vec2 cell = floor(st*2.);
        vec2 tile = fract(st*2.);
        if (tile.y > 1./6. && tile.y < .99 && tile.x > .006 && tile.x < .994) {
          id = cell.x + 2.*cell.y;
          at = vec2(tile.x, (tile.y-1./6.)*1.2);
        }
      }
      if (id > -.5 && uReady[int(id)] > .5) {
        vec2 coord = (vec2(mod(id,2.), floor(id/2.)) + at)*.5;
        vec3 cam = texture2D(uFeeds, vec2(coord.x, 1.-coord.y)).rgb;
        // Slightly compressed highlights, with automatic camera gain after dark.
        cam *= mix(1.55, 4.3, uCabNight);
        rgb = diffuse * cam / (cam + vec3(.88));
      }
    }
    vec3 V = normalize(vToEye);
    vec3 N = normalize(vPanelNormal);
    float grazing = 1. - clamp(dot(N,V),0.,1.);
    vec2 margin = min(st,1.-st);
    float edge = min(margin.x, margin.y);
    float bleed = exp(-edge*42.);
    float backlight = .97 + .036*cos(4.7*st.x + 2.9*st.y) - .055*dot(st-.5,st-.5);
    vec3 black = vec3(.003,.006,.011)*(1.+1.7*bleed+3.*grazing);
    rgb = (rgb * backlight * mix(vec3(1.),vec3(.72,.83,.93),grazing) + black) * uBacklight;
    // No high-frequency energy past Nyquist. RGB stripes disappear before the pixel mask.
    vec2 grid = 1. - smoothstep(vec2(.15), vec2(.40), footprint);
    vec2 seam = smoothstep(vec2(.33), vec2(.49),abs(fract(pixel)-.5));
    float stripe = 1.-smoothstep(.055,.14,footprint.x);
    vec3 phosphor = cos(6.283185*(pixel.x-vec3(.16667,.5,.83333)));
    rgb *= 1. + uLcdGrid * (.43*stripe*phosphor - dot(seam,grid)*.65);
    // Soft reflection of the bright upper glazing and the two ceiling strips.
    vec3 refl = reflect(-V,N);
    vec3 up = mat3(viewMatrix)*vec3(0.,1.,0.);
    float elevation = dot(refl, up);
    float glass = .03 + .28*smoothstep(.22,.94,elevation)
       + .24*exp(-pow(abs(elevation-.49)*11.,2.)) + .55*grazing*grazing;
    float smudge = 0.;
    for (int k = 0; k < 4; k++) {
      float f = float(k);
      vec2 p = (st - vec2(.18+.21*f, .34+.4*fract(f*.618))) * vec2(1.33,1.);
      float r = length(p*vec2(1.,.72));
      float ridges = .72 + .28*sin(r*520.) * (1.-smoothstep(.4,1.2,fwidth(r*520.)));
      smudge += exp(-r*r*520.) * ridges;
    }
    rgb += vec3(.69,.84,1.) * uLcdGlass * (glass*(1.+1.1*smudge) + .045*smudge) * mix(.7,.14,uCabNight);
    diffuseColor.rgb = rgb * mix(.65,1.,smoothstep(0.,.012,edge));
  }
`

export function screenSurface(texture: T.CanvasTexture, feeds: ReturnType<typeof cabCameras>) {
  const m = new T.MeshBasicMaterial({ map: texture, toneMapped: false })
  // Apply the game's inverse display transform first so dressTrain won't replace this hook.
  displayReferred(m, 2.2)
  const display = m.onBeforeCompile
  attachHotCompile('cab', m, 'cab-lcd', (shader, renderer) => {
    display.call(m, shader, renderer)
    Object.assign(shader.uniforms, uniforms)
    const varyings = 'varying vec3 vToEye, vPanelNormal;\n'
    shader.vertexShader =
      varyings +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `
      #include <project_vertex>
      vToEye = -mvPosition.xyz;
      vPanelNormal = normalMatrix * normal;
    `,
      )
    shader.fragmentShader =
      varyings +
      `
      uniform sampler2D uFeeds;
      uniform vec4 uReady;
      uniform float uArrival;
      uniform float uLcdGrid, uLcdGlass, uBacklight, uCabNight;
    ` +
      shader.fragmentShader.replace('#include <map_fragment>', panel)
  })
  // Each cab factory owns its own render target, even after a Studio remount.
  const compile = m.onBeforeCompile
  m.onBeforeCompile = (shader, renderer) => {
    compile.call(m, shader, renderer)
    shader.uniforms.uFeeds = { value: feeds.target.texture }
    shader.uniforms.uReady = { value: feeds.ready }
    shader.uniforms.uArrival = feeds.arrival
  }
  m.addEventListener('dispose', () => feeds.target.dispose())
  return m
}
