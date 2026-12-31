import * as T from 'three'
import { lampGlsl, type ProjectedModel } from './projected.ts'
import { pedalGlsl } from './pedals.ts'
import { tuning } from './tuning.ts'
import { regionCoverage, regionFragment, regionPars, regionScale, regionUniforms, regionWear, boarded } from './regions.ts'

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
#endif
#ifndef SURFACE
attribute vec3 pigment;
#endif
attribute vec2 surface;
attribute vec4 pivot, condition, motion;
uniform vec2 bounds;
${varying}
#ifdef RIDER
// See RiderColours in motorcycle.ts.
vec3 unpackColour(float c){return pow(vec3(floor(c/65536.),mod(floor(c/256.),256.),mod(c,256.))/255.,vec3(2.2));}
#endif
#ifdef PEDALS
// PEDAL_MOTION
#endif
void main(){
 bodyPaint=body; stripePaint=stripe; trimPaint=trim;
 texCoord=uv; kind=surface; state=condition;
 // See packSignals in types.ts.
 float flags=floor(motion.y*.5); brakeSignal=motion.y-2.*flags;
 #ifdef PROJECTED
 signals=vec3(mod(flags,2.),mod(floor(flags*.5),2.),floor(flags*.25));
 #endif
 #ifdef RIDER
 // Shirt, trousers, helmet and skin (REGION in types.ts) are painted like the body, in their own colour.
 if(surface.x>8.5)bodyPaint=surface.x<9.5?stripe:unpackColour(surface.x<10.5?trim.x:surface.x<11.5?trim.y:trim.z);
 #endif
 #ifdef SURFACE
 // Where the point is at rest, so that wear stays put while the wheels turn. Wheels get none.
 tint=position; kind.y=step(1e-4,pivot.x);
 #else
 tint=pigment;
 #endif
 #ifdef SKINS
 skinLayer=skin;
 #endif
 localPos=position; localN=normal;
 // 1. Wheels roll about their own axle; pivot.x is rolling radius, pivot.y is axle Z.
 if(pivot.x>0.){
  float a=motion.x/pivot.x; mat2 roll=mat2(cos(a),sin(a),-sin(a),cos(a));
  localPos.yz=pivot.xy+roll*(position.yz-pivot.xy); localN.yz=roll*normal.yz;
 }
 #ifdef PEDALS
 if(surface.y>.5){
  vec2 place=localPos.yz-pivot.yz, facing=localN.yz;
  turnPedals(place,facing,position.x<0.,surface.y,motion.x,condition.z);
  localPos.yz=pivot.yz+place; localN.yz=facing;
 }
 #endif
 // 2. Front wheels, forks and handlebars yaw about (pivot.z, pivot.y) when pivot.w > 0.5.
 // Whatever pivot.w has over 1 is how far behind the axle they turn.
 if(pivot.w>.5&&abs(motion.z)>1e-4){
  float cs=cos(motion.z), ss=sin(motion.z);
  vec2 sp=vec2(pivot.z,pivot.y+1.-pivot.w);
  vec2 d=localPos.xz-sp;
  localPos.xz=sp+vec2(d.x*cs+d.y*ss,-d.x*ss+d.y*cs);
  localN.xz=vec2(localN.x*cs+localN.z*ss,-localN.x*ss+localN.z*cs);
 }
 // Buckle lower corners on the worst worn heavy vehicles only: the bus and the 5.9 m truck.
 float corner=smoothstep(.65,1.,abs(localPos.z)/bounds.y)*smoothstep(.55,1.,abs(localPos.x)/bounds.x);
 float crush=step(2.9,bounds.y)*corner*smoothstep(.68,1.,condition.y)*(1.-smoothstep(.62,1.44,localPos.y));
 #ifdef SURFACE
 crush*=1.-kind.y;
 #endif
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
#include <dithering_pars_fragment>
uniform vec3 sun, sunColour, skyColour, groundColour;
uniform float reflections, night, lamps, lampBoost, amber;
// SURFACE is a model with a surface map, SKINS one with several atlases in an array.
#ifdef SKINS
uniform sampler2DArray baseMap, surfaceMap;
flat varying float skinLayer;
#else
uniform sampler2D baseMap, segmentMap;
#ifdef SURFACE
uniform sampler2D surfaceMap;
#endif
#endif
#ifdef SURFACE
uniform vec4 glossLevel, wearLevel, dustLevel;
uniform vec2 bounds, axles;
uniform vec3 glossSharp, interiorTint, interiorLight;
uniform float roughnessView;
#ifdef PAINT
uniform float cabinLit, shine;
#endif
#endif
${regionPars}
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
#ifdef SURFACE
// The same surroundings for any finish: past semi-gloss only pavement below and sky above are left.
vec3 reflection(vec3 r,float g,float sharp){
 float up=smoothstep(-.75+.55*g,.75-.45*g,r.y);
 vec3 soft=mix(vec3(.085,.077,.071),mix(vec3(.6,.68,.78),vec3(.36,.5,.68),max(0.,r.y)),up);
 return sharp>0.?mix(soft,reflection(r,g),sharp):soft;
}
/** Metres round the body at a height, from the middle of the left side by the nose to the right
 * side and back by the tail. It runs on across the corners, so that wear does too, and gives the
 * mirrored sides different wear. */
float around(vec3 q){
 vec2 a=abs(q.xz);
 float side=smoothstep(.35,.75,a.x/bounds.x), end=smoothstep(.72,.85,a.y/bounds.y);
 float u=bounds.y-(bounds.y-a.y)*side+max(0.,bounds.x-a.x)*end;
 if(q.z<0.)u=-u;
 return q.x<0.?2.*(bounds.x+bounds.y)-u:u;
}
/** A place on the body in metres with its screen derivatives, and the way round the body. */
struct Spot{vec2 at,dx,dy;float loop;};
Spot spot(vec3 q,bool top){
 Spot s;
 s.loop=4.*(bounds.x+bounds.y);
 s.at=top?q.xz:vec2(around(q),q.y);
 s.dx=dFdx(s.at); s.dy=dFdy(s.at);
 // The count starts again at the back, which is no reason to blur there.
 s.dx.x-=s.loop*floor(s.dx.x/s.loop+.5); s.dy.x-=s.loop*floor(s.dy.x/s.loop+.5);
 return s;
}
/** Repeats a whole number of times on the way round, so that the ends meet. */
vec4 worn(sampler2D map,Spot s,float scale,vec2 offset){
 vec2 k=vec2(max(1.,floor(s.loop*scale+.5))/s.loop,scale);
 return textureGrad(map,s.at*k+offset,s.dx*k,s.dy*k);
}
#endif
void main(){
 int k=int(kind.x+.5);
 bool painted=k==0, glass=k==1, letter=k==7;
 #ifdef SKINS
 vec4 texel=texture(baseMap,vec3(texCoord,skinLayer));
 vec4 surf=texture(surfaceMap,vec3(texCoord,skinLayer));
 #else
 vec4 texel=texture2D(baseMap,texCoord);
 #ifdef SURFACE
 vec4 surf=texture2D(surfaceMap,texCoord);
 #endif
 #endif
 #ifdef SURFACE
 vec3 albedo=pow(texel.rgb,vec3(2.2));
 #ifdef PAINT
 // The atlas is black where there is paint, so that the sum has no halo at any mip level.
 albedo+=bodyPaint*clamp(surf.a*2.0079-1.0079,0.,1.);
 #endif
 #else
 vec3 albedo=tint*pow(texel.rgb,vec3(2.2));
 #endif
 #ifndef SURFACE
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
 ${regionFragment}
 vec3 V=normalize(cameraPosition-worldPos);
 vec3 N=normalize(worldN);
 #ifdef PAINT
 // Only front faces are drawn. On a rounded edge seen from across, a smooth normal may still look
 // away; turning it round would light that edge from below.
 N=normalize(N-min(0.,dot(N,V))*V);
 #else
 if(dot(N,V)<0.)N=-N;
 #endif
 float wet=state.x, damage=state.y;
 #if defined(PROJECTED)&&!defined(SURFACE)
 // The baked gates and opaque glass already include the trim and patina.
 wet*=.22;
 #endif
 float seed=state.z;
 vec3 axis=abs(localN);
 vec2 p=axis.y>.73?localPos.xz:vec2(axis.x>axis.z?localPos.z:localPos.x,localPos.y);
 #ifdef SURFACE
 // Hashed, or seeds a few apart would wear alike.
 vec2 offset=vec2(hash(vec2(seed*.713,23.)),hash(vec2(seed*.137,29.)));
 #else
 vec2 offset=fract(vec2(seed*.713,seed*.137));
 #endif
 vec2 uv1=p*.591+offset;
 float ground=1.-smoothstep(.05,min(1.4,height*.73),localPos.y);
 #ifdef SURFACE
 float gloss=surf.r, wheel=kind.y;
 float paint=clamp(surf.a*2.0079-1.0079,0.,1.);
 #ifdef RIDER
 float dressed=step(8.5,kind.x); // cloth and skin do not rust, dent or chip
 paint*=1.-dressed;
 #endif
 Spot place=spot(tint,axis.y>.73);
 ${regionScale}
 #ifdef CROSSWALLS
 // The way round the body does not pass a wall across its middle.
 if(axis.z>.73&&abs(tint.z)<bounds.y*.72){place.at=tint.xy; place.dx=dFdx(tint.xy); place.dy=dFdy(tint.xy);}
 #endif
 vec3 film=mix(worn(filmMap,place,.591,offset).rgb,vec3(.45,.5,.1),wheel);
 // 1. Fade. The same everywhere on one vehicle, so that the panels still match.
 vec2 faded=vec2(hash(vec2(seed*.417,13.)),hash(vec2(seed*.623,17.)))*2.-1.;
 float luma=dot(albedo,vec3(.2126,.7152,.0722));
 albedo=mix(albedo,max(vec3(0.),mix(vec3(luma),albedo,1.+faded.x*dustLevel.w))*(1.+faded.y*dustLevel.z),paint);
 // 2. Knocks: one mask each for the colour, the gloss and the dents.
 vec3 Nd=N; // the dented normal, for reflections
 float bent=0.;
 if(damage>0.&&paint>0.&&wheel<.5){
  vec3 wear=worn(wearMap,place,.501,offset).rgb;
  float patches=worn(impactMap,place,.38,offset.yx).b;
  // Dents and the areas they are in, without fine grain that would glitter in the sun.
  Spot wide=place;
  wide.dx.x+=wide.dx.x<0.?-.09:.09; wide.dy.y+=wide.dy.y<0.?-.09:.09;
  vec2 impact=worn(impactMap,wide,.38,offset.yx).rg;
  // Broad areas that have had a hard life: a few on most vehicles, nearly all of the worst ones.
  float rough=smoothstep(.8-.65*damage,1.15-.65*damage,worn(filmMap,wide,.113,offset.yx).g*2.2);
  float much=min(1.,damage*1.3)*paint;
  float repaint=min(1.,patches*rough*much*wearLevel.z);
  float rust=smoothstep(.66-.22*damage,.9-.22*damage,wear.r)*rough*much*(.45+.55*ground)*wearLevel.x;
  float scrape=smoothstep(.2,.7,wear.g)*mix(.35,1.,rough)*much*(.6+.4*ground)*wearLevel.y;
  float flake=smoothstep(.2,.7,wear.b)*rough*much*(.55+.45*ground)*wearLevel.y;
  // House paint by brush: nearly the old colour, a little too dark or too pale, with its own even sheen.
  #ifdef PAINT
  // Enough of a difference to see on black, and no whiter than white.
  albedo=mix(albedo,mix(vec3(dot(albedo,vec3(.33))),albedo,.8)*(faded.x>0.?.72:1.06)+.012,repaint);
  #else
  albedo=mix(albedo,mix(vec3(dot(albedo,vec3(.33))),albedo,.72)*(faded.x>0.?.66:1.35),repaint);
  #endif
  gloss=mix(gloss,.5,repaint*.8);
  // Primer, dull, where paint has flaked off.
  albedo=mix(albedo,vec3(.12,.1,.088),flake);
  gloss=mix(gloss,.09,flake);
  albedo=mix(albedo,vec3(.19,.066,.026)*(.5+film.r),rust);
  gloss=mix(gloss,.05,rust);
  // Fresh scrapes show bare metal.
  albedo=mix(albedo,vec3(.4,.385,.36),scrape*.8);
  gloss=mix(gloss,.36,scrape);
  vec3 tangent=normalize(cross(abs(N.y)>.95?vec3(0.,0.,1.):vec3(0.,1.,0.),N));
  vec2 dent=(impact-vec2(.502))*damage*rough*wearLevel.w*paint;
  vec3 bend=tangent*dent.x+cross(N,tangent)*dent.y;
  Nd=normalize(N+bend); N=normalize(N+bend*.6);
  bent=min(1.,length(bend)*2.5);
 }
 ${regionWear}
 // 3. Dust: from fairly clean to very dusty by vehicle, most of it low down and behind the wheels.
 vec2 past=axles-tint.z;
 vec2 spray=smoothstep(vec2(-.1),vec2(.45),past)*(1.-smoothstep(vec2(.6),vec2(2.1),past));
 #ifdef REGIONS
 float low=1.-smoothstep(.3,min(1.55,height*.5),localPos.y);
 #else
 float low=1.-smoothstep(.3,1.55,localPos.y);
 #endif
 float dirt=wet*(1.+(hash(vec2(seed*.271,19.))*2.-1.)*dustLevel.y)*dustLevel.x;
 dirt*=film.r*(.35+ground*.75)+film.g*ground*.7+film.b*(1.-abs(N.y))*.3+.3*max(0.,N.y)
  +max(spray.x,spray.y)*low*(.3+.9*film.g);
 dirt=mix(dirt,.2*wet*dustLevel.x,wheel);
 // Panes are wiped now and then, and the cabin is out of the weather.
 dirt*=mix(1.,.45,(1.-paint)*smoothstep(.7,.9,surf.r))*mix(1.,.4,step(surf.r,.7)*smoothstep(.02,.1,surf.g));
 #ifdef PAINT
 dirt*=mix(.55,1.,paint); // black trim and glass would turn brown
 #endif
 #ifdef RIDER
 dirt*=mix(.6,1.,paint)*(1.-.2*dressed); // a bike is wiped down, and its rider only a little dusty
 #endif
 #else
 vec3 film=texture2D(filmMap,uv1).rgb;
 float dirt=wet*(film.r*(.49+ground*.77)+.53*film.g*ground+film.b*(1.-abs(N.y))*.59+.14*max(0.,N.y));
 #endif
 #ifndef SURFACE
 float gloss=glass?.61:k==3?.52:painted?.226:k==8?.095:.026;
 #endif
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
 #ifdef SURFACE
 albedo=mix(albedo,vec3(.235,.183,.132)*(.45+.8*film.g),dirt);
 #else
 albedo=mix(albedo,vec3(.182,.133,.091)*(.31+film.g),dirt);
 #endif
 float hemi=clamp(.53+.47*N.y,0.,1.);
 vec3 ambient=mix(groundColour,skyColour,hemi);
 float shade=getShadowMask();
 float nl=max(0.,dot(sun,N));
 float ao=.54+.46*smoothstep(.02,.53,localPos.y);
 vec3 color=albedo*(ambient*.86+sunColour*shade*nl)*ao;
 #ifdef SURFACE
 vec3 R=reflect(-V,Nd);
 #else
 vec3 R=reflect(-V,N);
 #endif
 float fresnel=pow(1.-max(0.,dot(N,V)),4.);
 #ifdef SURFACE
 // Dust takes the shine off. What is left sets both how strong and how sharp a reflection is.
 gloss*=1.-dirt*.85;
 float spec=glossLevel.x*pow(gloss,glossLevel.y);
 float sharp=smoothstep(.45,.85,gloss);
 vec3 env=reflection(R,gloss,sharp)*reflections;
 float facing=glossLevel.z;
 #ifdef PAINT
 // Lacquer shows a clean horizon. On flat dark panels the blocks of the skyline would be stripes.
 vec3 horizon=mix(vec3(.075,.068,.063),mix(vec3(.68,.75,.84),vec3(.3,.45,.66),max(0.,R.y)),smoothstep(-.08,.2,R.y));
 env=mix(env,horizon*reflections,paint*sharp);
 facing+=shine*paint;
 #endif
 color+=spec*env*(facing+fresnel*glossLevel.w)*ao;
 float sunLevel=dot(sunColour,vec3(.2126,.7152,.0722))/.8;
 float sharpness=exp2(mix(glossSharp.x,glossSharp.y,gloss*(1.-.45*bent)));
 // A crumpled face spreads the sun over more of itself, so no part of it sparkles.
 color+=spec*(1.-.8*bent)*shade*pow(max(dot(R,sun),0.),sharpness)*glossSharp.z*sunLevel;
 #else
 float spec=gloss*(1.-dirt*.9);
 vec3 env=reflection(R,glass?1.:.29)*reflections;
 color+=spec*env*((glass?.34:.23)+fresnel*.69)*ao;
 float sunLevel=dot(sunColour,vec3(.2126,.7152,.0722))/.8;
 color+=spec*shade*pow(max(dot(R,sun),0.),glass?255.:89.)*2.65*sunLevel;
 #endif
 #ifdef SURFACE
 // The cabin behind the glass. Kept under the bloom threshold: tubes seen through dusty panes.
 float pick=hash(vec2(seed*.317,7.));
 #ifdef PAINT
 float lit=cabinLit;
 #else
 float lit=CABIN_SHARE;
 #endif
 float cabin=signals.z>1.5?0.:signals.z>.5?1.:night*step(pick,lit);
 if(cabin>0.&&surf.g>.003){
  float own=hash(vec2(seed*.731,3.));
  // Cloth and wood glow in their own colour, the dark glass in the light's.
  float top=max(texel.r,max(texel.g,texel.b));
  vec3 through=mix(vec3(1.),texel.rgb/max(top,.01),smoothstep(.1,.32,top));
  vec3 tube=interiorTint*mix(vec3(1.),vec3(1.12,1.,.8),own*interiorLight.y*2.);
  color+=tube*through*surf.g*(1.-.5*dirt)*cabin*interiorLight.x*(1.-interiorLight.y*hash(vec2(seed*.213,11.)));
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
 #ifdef SURFACE
 if(roughnessView>.5)gl_FragColor.rgb=vec3(pow(1.-gloss,2.2)*1.6);
 #endif
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
 #include <fog_fragment>
 ${regionCoverage}
 // For the Studio's roughness and normal views (tools/studio/view-modes.ts); no effect in the game.
 // This shader has a gloss strength rather than a roughness, so it is shown inverted.
 #define STUDIO_SURFACE
 float studioRoughness=1.-spec;
 vec3 studioNormal=N;
 #include <dithering_fragment>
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
  /** The surface map, an array when there are skins, and where the axles are along the vehicle. */
  surface?: { map: T.Texture | T.DataArrayTexture; axles: [front: number, rear: number] },
) {
  const cutout = !!projected?.regions
  const mat = new T.ShaderMaterial({
    lights: true,
    fog: true,
    side: projected ? T.FrontSide : T.DoubleSide,
    defines: {
      ...(projected && { PROJECTED: 1 }),
      ...(surface && { SURFACE: 1 }),
      ...(surface?.map instanceof T.DataArrayTexture && { SKINS: surface.map.image.depth }),
      ...(cutout && { REGIONS: 1 }),
      ...(boarded(projected?.regions) && { BOARDS: 1 }),
      ...(projected?.paint && { PAINT: 1 }),
      ...(projected?.rider && { RIDER: 1 }),
      ...((projected?.openwork || projected?.bars || projected?.openAbove !== undefined) && { CUTOUT: 1 }),
      ...(surface && projected?.openAbove !== undefined && { CROSSWALLS: 1 }),
      ...(projected?.pedals && { PEDALS: 1 }),
    },
    vertexShader: projected?.pedals ? vertexShader.replace('// PEDAL_MOTION', pedalGlsl()) : vertexShader,
    fragmentShader: fragmentShader
      .replace('CABIN_SHARE', String(projected?.cabinShare ?? 'interiorLight.z'))
      .replace('// LAMP_MASKS', () => (projected ? lampGlsl(projected) : '')),
    uniforms: {
      ...T.UniformsUtils.clone(T.UniformsLib.lights),
      ...T.UniformsUtils.clone(T.UniformsLib.fog),
      ...light,
      sun: { value: sun },
      height: { value: height },
      bounds: { value: new T.Vector2(width / 2, length / 2) },
      ...(projected && { ...tuning, ...projected.interior }),
      ...(surface && {
        surfaceMap: { value: surface.map },
        axles: { value: new T.Vector2(...surface.axles) },
        roughnessView: { value: 0 },
      }),
      ...(projected?.paint && { cabinLit: projected.paint.cabinLit, shine: projected.paint.shine }),
      ...(projected?.regions && regionUniforms(projected.regions)),
      baseMap: { value: base },
      segmentMap: { value: mask },
      letters: { value: shared.letters },
      filmMap: { value: shared.film },
      wearMap: { value: shared.wear },
      impactMap: { value: shared.impact },
    },
  })
  if (cutout) {
    mat.alphaToCoverage = true
    // Read by the shadow pass, which cuts out the same holes.
    Object.assign(mat, { map: base })
  }
  return mat
}
