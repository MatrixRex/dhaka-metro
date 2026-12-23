import * as T from 'three'
import { lampGlsl, type ProjectedModel } from './projected.ts'
import { tuning } from './tuning.ts'

const varying = /* glsl */ `
varying vec3 localPos, worldPos, worldN, localN, tint;
varying vec2 texCoord, kind;
flat varying vec3 bodyPaint, stripePaint, trimPaint;
flat varying vec4 state;
flat varying float brakeSignal;
#ifdef PROJECTED
// Turn signal on the left and on the right, then the cabin light: 0 by night, 1 on, 2 off.
flat varying vec3 signals;
#endif
`
const vertexShader = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
#include <shadowmap_pars_vertex>
attribute vec3 body, stripe, trim;
#ifdef SKINS
// In place of pigment, which is always white here, to stay within 16 vertex attributes.
attribute float skin;
flat varying float skinLayer;
#else
attribute vec3 pigment;
#endif
attribute vec2 surface;
attribute vec4 pivot, condition, motion;
uniform vec2 bounds;
${varying}
void main(){
 bodyPaint=body; stripePaint=stripe; trimPaint=trim;
 texCoord=uv; kind=surface; state=condition;
 // See packSignals in types.ts.
 float flags=floor(motion.y*.5); brakeSignal=motion.y-2.*flags;
 #ifdef PROJECTED
 signals=vec3(mod(flags,2.),mod(floor(flags*.5),2.),floor(flags*.25));
 #endif
 #ifdef SKINS
 tint=vec3(1.); skinLayer=skin;
 #else
 tint=pigment;
 #endif
 localPos=position; localN=normal;
 // 1. Wheels roll about their own axle; pivot.x is rolling radius, pivot.y is axle Z.
 if(pivot.x>0.){
  float a=motion.x/pivot.x; mat2 roll=mat2(cos(a),sin(a),-sin(a),cos(a));
  localPos.yz=pivot.xy+roll*(position.yz-pivot.xy); localN.yz=roll*normal.yz;
 }
 // 2. Front wheels, forks and handlebars yaw about (pivot.z, pivot.y) when pivot.w > 0.5.
 if(pivot.w>.5&&abs(motion.z)>1e-4){
  float cs=cos(motion.z), ss=sin(motion.z);
  vec2 sp=vec2(pivot.z,pivot.y);
  vec2 d=localPos.xz-sp;
  localPos.xz=sp+vec2(d.x*cs+d.y*ss,-d.x*ss+d.y*cs);
  localN.xz=vec2(localN.x*cs+localN.z*ss,-localN.x*ss+localN.z*cs);
 }
 // Buckle lower corners on the worst worn heavy vehicles only.
 float corner=smoothstep(.65,1.,abs(localPos.z)/bounds.y)*smoothstep(.55,1.,abs(localPos.x)/bounds.x);
 float crush=step(3.3,bounds.y)*corner*smoothstep(.68,1.,condition.y)*(1.-smoothstep(.62,1.44,localPos.y));
 localPos.x-=sign(localPos.x)*crush*(.037+.044*sin(localPos.y*15.+condition.z));
 localPos.z-=sign(localPos.z)*crush*.024;
 // 3. Two-wheelers lean about the ground contact line along +Z (+motion.w = lean left toward +X).
 if(abs(motion.w)>1e-4){
  float cl=cos(motion.w), sl=sin(motion.w);
  localPos.xy=vec2(localPos.x*cl+localPos.y*sl,-localPos.x*sl+localPos.y*cl);
  localN.xy=vec2(localN.x*cl+localN.y*sl,-localN.x*sl+localN.y*cl);
 }
 vec4 worldPosition=modelMatrix*instanceMatrix*vec4(localPos,1.);
 worldPos=worldPosition.xyz;
 worldN=mat3(modelMatrix*instanceMatrix)*localN;
 vec3 transformedNormal=mat3(viewMatrix)*worldN;
 vec4 mvPosition=viewMatrix*worldPosition;
 gl_Position=projectionMatrix*mvPosition;
 #include <fog_vertex>
 #include <shadowmap_vertex>
}
`
const fragmentShader = /* glsl */ `
#include <common>
#include <packing>
#include <shadowmap_pars_fragment>
uniform bool receiveShadow;
#include <shadowmask_pars_fragment>
#include <fog_pars_fragment>
uniform vec3 sun, sunColour, skyColour, groundColour;
uniform float reflections, night, lamps, lampBoost, amber;
#ifdef SKINS
uniform sampler2DArray baseMap, surfaceMap;
uniform vec4 glossLevel;
uniform vec3 glossSharp, interiorTint, interiorLight;
uniform float roughnessView;
flat varying float skinLayer;
#else
uniform sampler2D baseMap, segmentMap;
#endif
uniform sampler2D filmMap, wearMap, impactMap, letters;
uniform float height;
#ifdef PROJECTED
uniform vec3 signalColour;
uniform float blink;
#endif
${varying}
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
vec3 reflection(vec3 r,float crisp){
 // Broken skyline, pale clouds and warm pavement reflected in the glass.
 float az=atan(r.x,r.z);
 float block=floor(az*20.);
 float line=.038+.061*hash(vec2(block,1.))+.049*sin(az*4.);
 float edge=mix(.15,.051,crisp);
 float sky=smoothstep(line-edge,line+edge,r.y);
 float band=smoothstep(-.28,.06,r.y);
 vec3 ground=mix(vec3(.096,.081,.071),vec3(.045,.052,.061),band);
 ground+=vec3(.038)*hash(vec2(block,3.))*band;
 vec3 cloud=mix(vec3(.86,.91,.97),vec3(.24,.431,.65),smoothstep(.0,.78,r.y));
 cloud+=.16*smoothstep(.54,.99,sin(az*6.+r.y*13.)*.35+sin(az*3.-r.y*8.)*.6);
 return mix(ground,cloud,sky);
}
#ifdef SKINS
// The same surroundings for any finish: past semi-gloss only pavement below and sky above are left.
vec3 reflection(vec3 r,float g,float sharp){
 float up=smoothstep(-.75+.55*g,.75-.45*g,r.y);
 vec3 soft=mix(vec3(.085,.077,.071),mix(vec3(.6,.68,.78),vec3(.36,.5,.68),max(0.,r.y)),up);
 return sharp>0.?mix(soft,reflection(r,g),sharp):soft;
}
#endif
void main(){
 int k=int(kind.x+.5);
 bool painted=k==0, glass=k==1, letter=k==7;
 #ifdef SKINS
 vec4 texel=texture(baseMap,vec3(texCoord,skinLayer));
 vec3 surf=texture(surfaceMap,vec3(texCoord,skinLayer)).rgb;
 #else
 vec4 texel=texture2D(baseMap,texCoord);
 #endif
 vec3 albedo=tint*pow(texel.rgb,vec3(2.2));
 #ifndef SKINS
 if(painted){
  vec3 mask=texture2D(segmentMap,texCoord).rgb;
  vec3 palette=bodyPaint*mask.r+stripePaint*mask.g+trimPaint*mask.b;
  albedo=palette*min(1.,texel.r*1.38);
 }else
 #endif
 if(letter){
  vec4 glyph=texture2D(letters,texCoord);
  if(glyph.a<.32)discard;
  albedo=pow(glyph.rgb,vec3(2.2));
 }else if(texel.a<.26)discard;
 vec3 V=normalize(cameraPosition-worldPos);
 vec3 N=normalize(worldN);
 if(dot(N,V)<0.)N=-N;
 float wet=state.x, damage=state.y;
 #ifdef PROJECTED
 // The baked gates and opaque glass already include the trim and patina.
 wet*=.22;
 #endif
 float seed=state.z;
 vec3 axis=abs(localN);
 vec2 p=axis.y>.73?localPos.xz:vec2(axis.x>axis.z?localPos.z:localPos.x,localPos.y);
 vec2 offset=fract(vec2(seed*.713,seed*.137));
 vec2 uv1=p*.591+offset;
 float ground=1.-smoothstep(.05,min(1.4,height*.73),localPos.y);
 vec3 film=texture2D(filmMap,uv1).rgb;
 float dirt=wet*(film.r*(.49+ground*.77)+.53*film.g*ground+film.b*(1.-abs(N.y))*.59+.14*max(0.,N.y));
 float gloss=glass?.61:k==3?.52:painted?.226:k==8?.095:.026;
 if(painted||letter){
  vec3 wear=texture2D(wearMap,p*.501+offset).rgb;
  vec3 impact=texture2D(impactMap,p*.657+offset).rgb;
  float repaint=step(.45,hash(floor(uv1*1.3)))*impact.b*damage;
  albedo=mix(albedo,albedo*.76+vec3(.118,.082,.035),repaint*.82);
  float rust=smoothstep(.46,.78,wear.r+damage*.215)*damage*(.46+.54*ground);
  float chips=smoothstep(.08,.68,wear.b+wear.g)*damage*(.48+.52*ground);
  albedo=mix(albedo,vec3(.214,.061,.021)*(.46+film.r),rust*(.55+.45*ground));
  albedo=mix(albedo,mix(vec3(.52,.49,.432),vec3(.069,.059,.05),wear.b),chips);
  vec3 tangent=normalize(cross(abs(N.y)>.95?vec3(0.,0.,1.):vec3(0.,1.,0.),N));
  vec3 bitangent=cross(N,tangent);
  vec2 dent=(impact.rg-vec2(.502))*1.79*damage*step(.32,hash(floor(p+offset)));
  N=normalize(N+tangent*dent.x+bitangent*dent.y);
  gloss*=1.-min(.9,rust+repaint);
 }
 dirt=clamp(dirt*(glass?.28:k==6?.08:1.),0.,.91);
 albedo=mix(albedo,vec3(.182,.133,.091)*(.31+film.g),dirt);
 float hemi=clamp(.53+.47*N.y,0.,1.);
 vec3 ambient=mix(groundColour,skyColour,hemi);
 float shade=getShadowMask();
 float nl=max(0.,dot(sun,N));
 float ao=.54+.46*smoothstep(.02,.53,localPos.y);
 vec3 color=albedo*(ambient*.86+sunColour*shade*nl)*ao;
 vec3 R=reflect(-V,N);
 float fresnel=pow(1.-max(0.,dot(N,V)),4.);
 #ifdef SKINS
 // Dust takes the shine off. What is left sets both how strong and how sharp a reflection is.
 gloss=surf.r*(1.-dirt*.7);
 float spec=glossLevel.x*pow(gloss,glossLevel.y);
 vec3 env=reflection(R,gloss,smoothstep(.45,.85,gloss))*reflections;
 color+=spec*env*(glossLevel.z+fresnel*glossLevel.w)*ao;
 float sunLevel=dot(sunColour,vec3(.2126,.7152,.0722))/.8;
 float sharpness=exp2(mix(glossSharp.x,glossSharp.y,gloss));
 color+=spec*shade*pow(max(dot(R,sun),0.),sharpness)*glossSharp.z*sunLevel;
 #else
 float spec=gloss*(1.-dirt*.9);
 vec3 env=reflection(R,glass?1.:.29)*reflections;
 color+=spec*env*((glass?.34:.23)+fresnel*.69)*ao;
 float sunLevel=dot(sunColour,vec3(.2126,.7152,.0722))/.8;
 color+=spec*shade*pow(max(dot(R,sun),0.),glass?255.:89.)*2.65*sunLevel;
 #endif
 #ifdef SKINS
 // The cabin behind the glass. Kept under the bloom threshold: tubes seen through dusty panes.
 float pick=hash(vec2(seed*.317,7.));
 float cabin=signals.z>1.5?0.:signals.z>.5?1.:night*step(pick,interiorLight.z);
 if(cabin>0.&&surf.g>.003){
  float own=hash(vec2(seed*.731,3.));
  // Cloth and wood glow in their own colour, the dark glass in the light's.
  float top=max(texel.r,max(texel.g,texel.b));
  vec3 through=mix(vec3(1.),texel.rgb/max(top,.01),smoothstep(.1,.32,top));
  vec3 tube=interiorTint*mix(vec3(1.),vec3(1.12,1.,.8),own*interiorLight.y*2.);
  color+=tube*through*surf.g*cabin*interiorLight.x*(1.-interiorLight.y*hash(vec2(seed*.213,11.)));
 }
 #endif
 vec3 glow=vec3(0.);
 float lamp=kind.y, coverage=1.,turn=0.;
 // LAMP_MASKS
 #ifdef PROJECTED
 // +X is the vehicle's left. A lens that signals stops being whatever lamp it also is.
 turn*=localPos.x>0.?signals.x:signals.y;
 coverage*=1.-turn;
 #endif
 if(lamp>.5&&coverage>0.){
  bool tail=lamp>=1.5&&lamp<2.5;
  vec3 lit=lamp<1.5?vec3(1.55,1.31,.86):tail?vec3(1.21,.011,.002):vec3(.85,.204,.006)*amber;
  float level=state.w*lamps;
  if(tail)level=max(level*.55,brakeSignal*1.65);
  glow=lit*level*(.22+texel.r)*coverage;
  color+=glow;
 }
 #ifdef PROJECTED
 if(turn>0.){
  float t=fract(blink+hash(vec2(seed*.519,5.)));
  // A bulb warms up and cools down, lit for a little over half of the cycle.
  vec3 amberGlow=signalColour*turn*smoothstep(0.,.07,t)*(1.-smoothstep(.55,.68,t));
  glow+=amberGlow;
  color+=amberGlow;
 }
 #endif
 // Compress highlights on pale roofs without reducing shadow contrast.
 color=min(color,vec3(.74))+.26*(1.-exp(-max(vec3(0.),color-.74)*3.85));
 gl_FragColor=vec4(color+glow*lampBoost,1.);
 #ifdef SKINS
 if(roughnessView>.5)gl_FragColor.rgb=vec3(pow(1.-gloss,2.2)*1.6);
 #endif
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
 #include <fog_fragment>
}
`
/** Light on the vehicles. A host shares these objects and updates their values. */
export function vehicleLight() {
  return {
    sunColour: { value: new T.Color().setRGB(0.862, 0.79, 0.739) },
    skyColour: { value: new T.Color().setRGB(0.574, 0.66, 0.793) },
    groundColour: { value: new T.Color().setRGB(0.234, 0.195, 0.17) },
    /** Strength of the painted sky in glass and paint. */
    reflections: { value: 1 },
    /** 0 by day to 1 by night, for cabin lights left to themselves. */
    night: { value: 0 },
    /** Multiplies each instance's lamp state. */
    lamps: { value: 1 },
    /** Extra lamp brightness past the highlight compression. */
    lampBoost: { value: 0 },
    amber: { value: 1 },
  }
}
export type VehicleLight = ReturnType<typeof vehicleLight>

/** Keep the Studio inspector and the game on the same sky and sun exposure. */
export function setVehicleLight(light: VehicleLight, s: {
  sunColour: T.Color
  sunPower: number
  sky: T.Color
  ground: T.Color
  ambient: number
  level: number
}) {
  light.sunColour.value.copy(s.sunColour).multiplyScalar(s.sunPower / Math.PI)
  light.skyColour.value.copy(s.sky).multiplyScalar(s.ambient / Math.PI)
  light.groundColour.value.copy(s.ground).multiplyScalar(s.ambient / Math.PI)
  light.reflections.value = s.level
}

export function material(
  base: T.Texture,
  mask: T.Texture,
  shared: Record<string, T.Texture>,
  sun: T.Vector3,
  width: number,
  length: number,
  height: number,
  light: VehicleLight = vehicleLight(),
  /** Set for a Blender model. */
  projected?: ProjectedModel,
  /** Gloss, cabin light and turn signal masks of the skins. */
  surface?: T.DataArrayTexture,
) {
  return new T.ShaderMaterial({
    lights: true,
    fog: true,
    side: projected ? T.FrontSide : T.DoubleSide,
    defines: {
      ...(projected && { PROJECTED: 1 }),
      ...(surface && { SKINS: surface.image.depth }),
    },
    vertexShader,
    fragmentShader: fragmentShader.replace('// LAMP_MASKS', () => (projected ? lampGlsl(projected) : '')),
    uniforms: {
      ...T.UniformsUtils.clone(T.UniformsLib.lights),
      ...T.UniformsUtils.clone(T.UniformsLib.fog),
      ...light,
      sun: { value: sun },
      height: { value: height },
      bounds: { value: new T.Vector2(width / 2, length / 2) },
      ...(projected && tuning),
      ...(surface && { surfaceMap: { value: surface }, roughnessView: { value: 0 } }),
      baseMap: { value: base },
      segmentMap: { value: mask },
      letters: { value: shared.letters },
      filmMap: { value: shared.film },
      wearMap: { value: shared.wear },
      impactMap: { value: shared.impact },
    },
  })
}
