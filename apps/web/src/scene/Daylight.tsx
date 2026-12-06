// Light and sky for the site: one sun that follows the chosen hour, a painted sky dome with a sun disc,
// clouds, a twilight glow and stars, and soft fill light. At night a cool moonlight keeps the lots readable
// while lamps, windows and lot edges glow. No HDR file and no extra lights: the dome is one shader.
import { useEffect, useMemo, useRef } from "react";
import { useThree } from "@react-three/fiber";
import * as THREE from "three";
import { siteTime, skyDir, sunPosition } from "./celestial";
import { smooth } from "./ground";
import { SKY } from "./glow";

const deg = Math.PI / 180;
const C = (h: string) => new THREE.Color(h);
/** night -> golden hour -> full day, by two blend factors */
const tri = (night: string, golden: string, day: string, g: number, d: number) => C(night).lerp(C(golden), g).lerp(C(day), d);

/** Everything the scene needs to know about the light at a local hour (0..24) at the site. */
export function daylightAt(hour: number) {
  const sun = sunPosition(siteTime(hour));
  const alt = sun.alt / deg;
  const g = smooth(-7, 3, alt); // 0 at night, 1 once the sun is up
  const d = smooth(7, 28, alt); // 0 at golden hour, 1 in full daylight
  const day = smooth(-6, 10, alt);
  const golden = g * (1 - d);
  const night = 1 - smooth(-7, 1, alt);
  const sunDir = new THREE.Vector3(...skyDir(sun));
  // the light that casts shadows: the sun, or after dark a moon on the opposite side
  const dir = alt > -1 ? sunDir.clone() : new THREE.Vector3(-sunDir.x, 0, -sunDir.z).normalize().setY(1.1).normalize();
  if (dir.y < 0.22) { dir.y = 0.22; dir.normalize(); }
  return {
    day, golden, night, dir, sunDir, alt,
    lightI: night > 0.5 ? 0.55 : 0.6 + 2.5 * g + 0.2 * d,
    lightColor: night > 0.5 ? C("#aebfff") : tri("#ff9a52", "#ffb974", "#fff3e0", g, d),
    hemiSky: tri("#4a61a0", "#ffd2ad", "#dbe8f6", g, d),
    hemiGround: tri("#1c2433", "#5d5444", "#6f7a5e", g, d),
    hemiI: 0.32 + 0.26 * g,
    envI: 0.14 + 0.36 * g,
    // the horizon is also the colour of the haze that swallows the far hills
    horizon: tri("#24324f", "#f2c393", "#dde7ec", g, d),
    zenith: tri("#0b1530", "#5a76b4", "#4c84c8", g, d),
    sunColor: tri("#ff7a3c", "#ffc27a", "#fff2d6", g, d),
  };
}
export type Daylight = ReturnType<typeof daylightAt>;

const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    // rotation only: the sky is infinitely far, wherever the camera goes
    vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
    gl_Position = p.xyww; // always at the far plane
  }`;

const SKY_FRAG = /* glsl */ `
  uniform vec3 uHorizon; uniform vec3 uZenith; uniform vec3 uSunDir; uniform vec3 uSunColor;
  uniform float uNight; uniform float uGolden; uniform float uClouds;
  varying vec3 vDir;
  float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float h31(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float vn(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < CLOUD_OCTAVES; i++) { s += a * vn(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    // gradient: haze at the horizon, deep colour overhead
    vec3 col = mix(uHorizon, uZenith, pow(smoothstep(-0.03, 0.62, h), 0.65));
    float sd = max(dot(d, normalize(uSunDir)), 0.0);
    float sunUp = smoothstep(-0.12, 0.02, uSunDir.y);
    // twilight: a warm band on the sun's side of the horizon
    float band = (1.0 - smoothstep(0.0, 0.32, abs(h))) * pow(sd * 0.5 + 0.5, 3.0);
    col += uSunColor * band * (uGolden * 0.55 + uNight * 0.12) * (1.0 - uNight * 0.6);
    // glow around the sun and the disc itself
    col += uSunColor * (pow(sd, 12.0) * 0.35 + pow(sd, 120.0) * 0.6) * sunUp;
    col = mix(col, uSunColor * 4.0, smoothstep(0.99955, 0.99975, sd) * sunUp);
    #if CLOUD_OCTAVES > 0
    // clouds on a high flat layer, lit from the sun's side
    if (h > 0.0) {
      vec2 uv = d.xz / (h + 0.12) * 1.4;
      float c = fbm(uv + vec2(3.7, 1.3));
      float cover = smoothstep(0.52 - uClouds * 0.12, 0.78, c) * smoothstep(0.0, 0.12, h);
      vec3 lit = mix(vec3(1.0), uSunColor * 1.15, 0.35 + uGolden * 0.5);
      vec3 shade = mix(uZenith, uHorizon, 0.55) * mix(0.95, 0.55, uNight);
      vec3 cloud = mix(shade, lit * (1.0 - uNight * 0.85), smoothstep(0.55, 0.95, c) * 0.6 + pow(sd, 4.0) * 0.6);
      col = mix(col, cloud, cover * mix(0.85, 0.55, uNight));
    }
    #endif
    // stars and a moon after dark
    if (uNight > 0.01 && h > 0.0) {
      vec3 p = d * 260.0, cell = floor(p);
      float r = h31(cell);
      float star = step(0.9965, r) * (1.0 - smoothstep(0.0, 0.42, length(fract(p) - 0.5)));
      col += vec3(0.85, 0.9, 1.0) * star * (0.6 + 1.2 * fract(r * 91.7)) * uNight * smoothstep(0.04, 0.3, h);
      vec3 moonDir = normalize(vec3(-uSunDir.x, 0.55, -uSunDir.z));
      float md = max(dot(d, moonDir), 0.0);
      col += vec3(0.75, 0.82, 1.0) * (smoothstep(0.99935, 0.9996, md) * 1.4 + pow(md, 60.0) * 0.18) * uNight;
    }
    // ease into the ground haze below the horizon
    col = mix(col, uHorizon, 1.0 - smoothstep(-0.06, 0.0, h));
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export function DaylightRig({ light: s, center, radius, shadows, shadowMap, clouds }: {
  light: Daylight; center: { x: number; z: number }; radius: number; shadows: boolean; shadowMap: number; clouds: number;
}) {
  const { scene, gl, invalidate } = useThree();
  const r = radius;

  useEffect(() => {
    scene.background = s.horizon.clone();
    if (scene.fog) (scene.fog as THREE.Fog).color.copy(s.horizon);
    (scene as any).environmentIntensity = s.envI;
    invalidate();
  }, [s, scene, invalidate]);

  // the shadow map is drawn once and again only when something that casts a shadow changes (see ShadowKeeper)
  useEffect(() => {
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
    return () => { gl.shadowMap.autoUpdate = true; };
  }, [gl]);

  const sun = useRef<THREE.DirectionalLight>(null!);
  const target = useMemo(() => new THREE.Object3D(), []);
  useEffect(() => {
    target.position.set(center.x, 0, center.z);
    target.updateMatrixWorld();
    sun.current.target = target;
  }, [center.x, center.z, target]);
  useEffect(() => {
    // a new map size needs a new render target
    const sh = sun.current.shadow;
    sh.map?.dispose();
    sh.map = null as any;
    gl.shadowMap.needsUpdate = true;
    invalidate();
  }, [shadowMap, shadows, gl, invalidate]);
  const lp = s.dir.clone().multiplyScalar(r * 2.4).add(new THREE.Vector3(center.x, 0, center.z));

  const dome = useMemo(() => new THREE.ShaderMaterial({
    defines: { CLOUD_OCTAVES: clouds },
    uniforms: {
      uHorizon: { value: new THREE.Color() }, uZenith: { value: new THREE.Color() }, uSunDir: { value: new THREE.Vector3() },
      uSunColor: { value: new THREE.Color() }, uNight: { value: 0 }, uGolden: { value: 0 }, uClouds: { value: 0.5 },
    },
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
  }), [clouds]);
  useEffect(() => () => dome.dispose(), [dome]);
  const u = dome.uniforms;
  u.uHorizon.value.copy(s.horizon);
  u.uZenith.value.copy(s.zenith);
  u.uSunDir.value.copy(s.sunDir);
  u.uSunColor.value.copy(s.sunColor);
  u.uNight.value = s.night;
  u.uGolden.value = s.golden;
  SKY.uHorizon.value.copy(s.horizon);
  SKY.uZenith.value.copy(s.zenith);
  SKY.uSunDir.value.copy(s.sunDir);
  SKY.uSunColor.value.copy(s.sunColor);

  const size = shadows ? shadowMap : 512;
  // the shadow camera covers the site and its frame of trees, not the distant land
  const sr = r * 1.35;
  return (
    <>
      <primitive object={target} />
      <hemisphereLight args={[s.hemiSky, s.hemiGround, s.hemiI]} />
      <directionalLight
        ref={sun}
        position={[lp.x, lp.y, lp.z]}
        intensity={s.lightI}
        color={s.lightColor}
        castShadow={shadows}
        shadow-mapSize={[size, size]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.05}
        shadow-camera-left={-sr}
        shadow-camera-right={sr}
        shadow-camera-top={sr}
        shadow-camera-bottom={-sr}
        shadow-camera-near={r * 0.3}
        shadow-camera-far={r * 5}
      />
      <mesh material={dome} renderOrder={-10} frustumCulled={false} onUpdate={(m) => (m.raycast = () => {})}>
        <sphereGeometry args={[1, 32, 16]} />
      </mesh>
    </>
  );
}

/** Asks for the shadow map to be drawn again whenever one of the given values changes. Mount it after the things that cast shadows. */
export function ShadowKeeper({ watch }: { watch: unknown[] }) {
  const { gl, invalidate } = useThree();
  useEffect(() => {
    gl.shadowMap.needsUpdate = true;
    invalidate();
    // and once more after instanced meshes have had their matrices uploaded
    const id = requestAnimationFrame(() => { gl.shadowMap.needsUpdate = true; invalidate(); });
    return () => cancelAnimationFrame(id);
  }, watch); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
