// One atmosphere for everything in the scene. Replaces three's fog, sun shadow and tone mapping code with:
// height haze that takes the colour of the sky behind it, a second wide shadow map so the whole city is shaded
// while the lots stay sharp, drifting cloud shadows, and a photographic tone curve that is the same on every tier.
// Import this file before any material is compiled.
import * as THREE from "three";
import { NIGHT } from "./glow";

/** Shared by every shader. Values change with the hour; nothing recompiles. */
export const ATM = {
  atmHorizon: { value: new THREE.Color("#dde7ec") },
  atmZenith: { value: new THREE.Color("#4c84c8") },
  atmSunDir: { value: new THREE.Vector3(0, 1, 0) },
  atmSunColor: { value: new THREE.Color("#fff2d6") },
  /** x golden hour, y night, z cloud shadow strength, w seconds */
  atmMood: { value: new THREE.Vector4(0, 0, 0, 0) },
  /** x density per metre, y fall-off per metre of height, z sea level */
  atmFog: { value: new THREE.Vector4(0.00022, 0.006, 0, 0) },
  atmClouds: { value: null as THREE.Texture | null },
  uNight: NIGHT,
};
export const TIME = { get value() { return ATM.atmMood.value.w; }, set value(t: number) { ATM.atmMood.value.w = t; } };

/** Adds the shared values to a shader. Call it from every custom onBeforeCompile. */
export const withAtmosphere = (s: { uniforms: Record<string, THREE.IUniform> }) => { Object.assign(s.uniforms, ATM); };
THREE.Material.prototype.onBeforeCompile = withAtmosphere as any;

export const ATM_PARS = /* glsl */ `
#ifndef ATM_PARS
#define ATM_PARS
uniform vec3 atmHorizon; uniform vec3 atmZenith; uniform vec3 atmSunDir; uniform vec3 atmSunColor; uniform vec4 atmMood; uniform vec4 atmFog;
float atmH(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float atmN(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(atmH(i), atmH(i + vec2(1, 0)), f.x), mix(atmH(i + vec2(0, 1)), atmH(i + vec2(1, 1)), f.x), f.y); }
/** Clear sky in a direction: haze at the horizon, deep colour overhead, warmth on the sun's side. */
vec3 atmSky(vec3 d) {
  float h = max(d.y, 0.0);
  vec3 col = mix(atmHorizon, atmZenith, pow(smoothstep(-0.02, 0.7, h), 0.55));
  float sd = max(dot(d, atmSunDir), 0.0);
  float up = smoothstep(-0.16, 0.03, atmSunDir.y);
  float az = pow(max(dot(normalize(d.xz + 1e-5), normalize(atmSunDir.xz + 1e-5)) * 0.5 + 0.5, 0.0), 2.6);
  float band = exp(-h * 5.5) * az;
  col = mix(col, atmSunColor * 1.15, band * (atmMood.x * 0.72 + 0.10 * (1.0 - atmMood.y)) * mix(1.0, 0.35, atmMood.y));
  col += atmSunColor * (pow(sd, 9.0) * 0.16 + pow(sd, 90.0) * 0.45) * up;
  return col;
}
#endif`;

const C = THREE.ShaderChunk as Record<string, string>;
const common = C.common;
/**
 * How much work a shader does per pixel. 0, for weak phones: no reflections or highlights, haze from a few
 * multiplications. 1, for phones: shadows from four samples. 2: everything. Call it before the scene is made; a new
 * canvas compiles everything afresh. A material that defines MATTE never pays for reflections: land, leaves, hedges.
 */
export const setShading = (level: number) => { C.common = (level === 0 ? "#define LITE\n" : "") + (level < 2 ? "#define FEW_TAPS\n" : "") + common; };
C.fog_pars_vertex = `#ifdef USE_FOG\n varying vec3 vFogVec;\n#endif`;
C.fog_vertex = `#ifdef USE_FOG\n vFogVec = transpose(mat3(viewMatrix)) * mvPosition.xyz;\n#endif`;
C.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
  varying vec3 vFogVec;
  ${ATM_PARS}
  #ifdef LITE
  vec3 atmApply(vec3 col, vec3 rel) {
    float d2 = dot(rel, rel), dist = sqrt(d2);
    float k = atmFog.x * dist * max(0.35, 1.0 - (max(cameraPosition.y - atmFog.z, 0.0) + rel.y * 0.5) * atmFog.y * 0.7);
    vec3 t = 1.0 / (1.0 + k * vec3(0.82, 1.0, 1.26) * (1.0 + k * 0.6));
    float q = dot(rel.xz, atmSunDir.xz) * inversesqrt((dot(rel.xz, rel.xz) + 1e-3) * (dot(atmSunDir.xz, atmSunDir.xz) + 1e-3)) * 0.5 + 0.5;
    vec3 sky = mix(atmHorizon, atmSunColor * 1.1, q * q * q * (atmMood.x * 0.62 + 0.08) * (1.0 - 0.7 * atmMood.y));
    return mix(sky, col, t);
  }
  #else
  vec3 atmApply(vec3 col, vec3 rel) {
    float dist = length(rel); vec3 dir = rel / max(dist, 1e-3);
    float dh = rel.y * atmFog.y;
    float path = abs(dh) > 1e-3 ? (1.0 - exp(-dh)) / dh : 1.0;
    float k = atmFog.x * exp(-max(cameraPosition.y - atmFog.z, 0.0) * atmFog.y) * path * dist;
    vec3 t = exp(-k * vec3(0.82, 1.0, 1.26));
    return col * t + atmSky(normalize(vec3(dir.x, max(dir.y, 0.0) * 0.6 + 0.015, dir.z))) * (1.0 - t);
  }
  #endif
#endif`;
// haze belongs in the light, before the tone curve; three adds it after
C.fog_fragment = "";
C.tonemapping_fragment = /* glsl */ `
#if defined( USE_FOG ) && ! defined( NO_ATM_FOG )
  gl_FragColor.rgb = atmApply(gl_FragColor.rgb, vFogVec);
#endif
// one broken pixel would spread through the bloom and blank the picture
if ( ! ( dot( gl_FragColor.rgb, vec3( 1.0 ) ) < 4000.0 ) ) gl_FragColor.rgb = vec3( 0.0 );
${C.tonemapping_fragment}`;

/** The tone curve: neutral shadows, a long shoulder, and colour that stays true in the highlights. */
export const TONE_GLSL = /* glsl */ `
vec3 siteTone(vec3 x) {
  x = max(x, 0.0);
  // filmic curve on brightness, blended with a per-channel one so bright colours roll off to white
  const float A = 0.24, B = 0.30, CC = 0.13, D = 0.20, E = 0.012, F = 0.30;
  #define SITE_CURVE(v) (((v) * (A * (v) + CC * B) + D * E) / ((v) * (A * (v) + B) + D * F) - E / F)
  float W = 6.5;
  float white = SITE_CURVE(W);
  vec3 v = x * 1.75;
  vec3 ch = SITE_CURVE(v) / white;
  float l = dot(v, vec3(0.2126, 0.7152, 0.0722));
  float lc = SITE_CURVE(l) / white;
  vec3 keep = v / max(l, 1e-4) * lc;
  vec3 c = mix(ch, keep, 0.38 * (1.0 - smoothstep(0.55, 1.0, lc)));
  float g = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(g), c, 1.14);
  c = clamp(c, 0.0, 1.0);
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.42);
  return clamp(c, 0.0, 1.0);
}`;
C.tonemapping_pars_fragment = C.tonemapping_pars_fragment.replace(
  "vec3 CustomToneMapping( vec3 color ) { return color; }",
  `${TONE_GLSL}\nvec3 CustomToneMapping( vec3 color ) { return siteTone(color * toneMappingExposure); }`,
);

// sun and shadows: light 0 carries the sharp map around the site, light 1 only lends its wide map
const dirStart = C.lights_fragment_begin.indexOf("#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )");
const dirEnd = C.lights_fragment_begin.indexOf("#if ( NUM_RECT_AREA_LIGHTS > 0 ) && defined( RE_Direct_RectArea )");
C.lights_fragment_begin = C.lights_fragment_begin.slice(0, dirStart) + /* glsl */ `
#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )
  DirectionalLight directionalLight = directionalLights[ 0 ];
  getDirectionalLightInfo( directionalLight, directLight );
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
  if ( receiveShadow ) {
    DirectionalLightShadow sunShadow = directionalLightShadows[ 0 ];
    float lit;
    #if NUM_DIR_LIGHT_SHADOWS > 1
      vec2 sunEdge = abs( vDirectionalShadowCoord[ 0 ].xy - 0.5 ) * 2.0;
      float sharp = 1.0 - smoothstep( 0.88, 0.97, max( sunEdge.x, sunEdge.y ) );
      lit = sharp > 0.0 ? getShadow( directionalShadowMap[ 0 ], sunShadow.shadowMapSize, sunShadow.shadowIntensity, sunShadow.shadowBias, sunShadow.shadowRadius, vDirectionalShadowCoord[ 0 ] ) : 1.0;
      if ( sharp < 1.0 ) {
        sunShadow = directionalLightShadows[ 1 ];
        lit = mix( getShadow( directionalShadowMap[ 1 ], sunShadow.shadowMapSize, sunShadow.shadowIntensity, sunShadow.shadowBias, sunShadow.shadowRadius, vDirectionalShadowCoord[ 1 ] ), lit, sharp );
      }
    #else
      lit = getShadow( directionalShadowMap[ 0 ], sunShadow.shadowMapSize, sunShadow.shadowIntensity, sunShadow.shadowBias, sunShadow.shadowRadius, vDirectionalShadowCoord[ 0 ] );
    #endif
    #ifdef LEAVES
      lit = mix( 0.42, 1.0, lit ); // light filters through a crown, it is never a solid shadow
    #endif
    directLight.color *= lit;
  }
  #endif
  #if defined( USE_FOG ) && ! defined( LITE )
  if ( atmMood.z > 0.0 ) {
    vec2 cs = ( cameraPosition + vFogVec ).xz * 0.0021 + vec2( atmMood.w * 0.0045, atmMood.w * 0.0018 );
    float cover = atmN( cs ) * 0.65 + atmN( cs * 2.7 + 5.0 ) * 0.35;
    directLight.color *= 1.0 - atmMood.z * smoothstep( 0.52, 0.72, cover );
  }
  #endif
  #ifdef RELIEF
    directLight.color *= mix( 1.0, reliefSun, reliefK );
  #endif
  RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#endif

` + C.lights_fragment_begin.slice(dirEnd);

// matte things and the light version leave highlights and mirror images out of the lighting altogether
C.lights_physical_pars_fragment = C.lights_physical_pars_fragment
  .replace("reflectedLight.directSpecular += irradiance * BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material );", "#if ! defined( LITE ) && ! defined( MATTE )\n reflectedLight.directSpecular += irradiance * BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material );\n#endif")
  .replace(/(void RE_IndirectSpecular_Physical\([^)]*\) *\{)([\s\S]*?)\n\}/, "$1\n#if defined( LITE ) || defined( MATTE )\n reflectedLight.indirectDiffuse += material.diffuseColor * irradiance * RECIPROCAL_PI;\n#else$2\n#endif\n}");
C.lights_fragment_maps = C.lights_fragment_maps.replace("#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )", "#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular ) && ! defined( MATTE )");
C.shadowmap_pars_fragment = C.shadowmap_pars_fragment.replace("#if defined( SHADOWMAP_TYPE_PCF )", `#if defined( FEW_TAPS )
      vec2 st = shadowCoord.xy * shadowMapSize - 0.5, sf = fract( st ), sp = ( floor( st ) + 0.5 ) / shadowMapSize, sd = 1.0 / shadowMapSize;
      shadow = mix(
        mix( texture2DCompare( shadowMap, sp, shadowCoord.z ), texture2DCompare( shadowMap, sp + vec2( sd.x, 0.0 ), shadowCoord.z ), sf.x ),
        mix( texture2DCompare( shadowMap, sp + vec2( 0.0, sd.y ), shadowCoord.z ), texture2DCompare( shadowMap, sp + sd, shadowCoord.z ), sf.x ), sf.y );
    #elif defined( SHADOWMAP_TYPE_PCF )`);
