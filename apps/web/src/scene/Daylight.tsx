// Light and sky for the site: one sun that follows the chosen hour, a sky with lit clouds, stars and a moon, and
// the light that sky throws back on everything. Clouds are painted into a texture once per change of hour and the
// dome only reads it, so a detailed sky costs a phone next to nothing. No HDR file is downloaded.
import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { siteTime, skyDir, sunPosition } from "./celestial";
import { smooth } from "./ground";
import { ATM, ATM_PARS } from "./atmos";

const deg = Math.PI / 180;
const C = (h: string) => new THREE.Color(h);
/** night -> golden hour -> full day, by two blend factors */
const tri = (night: string, golden: string, day: string, g: number, d: number) => C(night).lerp(C(golden), g).lerp(C(day), d);

/** Everything the scene needs to know about the light at a local hour (0..24) at the site. */
export function daylightAt(hour: number) {
  const sun = sunPosition(siteTime(hour));
  const alt = sun.alt / deg;
  const g = smooth(-7, 3, alt); // 0 at night, 1 once the sun is up
  const d = smooth(9, 30, alt); // 0 at golden hour, 1 in full daylight
  const golden = g * (1 - d);
  const night = 1 - smooth(-7, 1, alt);
  const sunDir = new THREE.Vector3(...skyDir(sun));
  // the light that casts shadows: the sun, or after dark a moon on the opposite side
  const dir = alt > -1 ? sunDir.clone() : new THREE.Vector3(-sunDir.x, 0, -sunDir.z).normalize().setY(1.1).normalize();
  // never quite as low as the real sun gets: long shadows, but the ground still catches the light
  const LOW = 0.36;
  if (dir.y < LOW) { const h = Math.hypot(dir.x, dir.z) || 1, k = Math.sqrt(1 - LOW * LOW) / h; dir.set(dir.x * k, LOW, dir.z * k); }
  return {
    golden, night, dir, sunDir, alt,
    lightI: night > 0.5 ? 1.7 : 0.7 + 4.9 * g - 0.3 * d,
    lightColor: night > 0.5 ? C("#a9bcff") : tri("#ff9a52", "#ffc48c", "#fff1dc", g, d),
    hemiSky: tri("#6f86c8", "#a6b8da", "#c4d9f4", g, d),
    hemiGround: tri("#4a4238", "#6a5f4c", "#7a7a62", g, d),
    hemiI: 0.30 - 0.06 * d + 0.75 * night + 0.52 * golden,
    envI: 0.62 - 0.08 * d + 0.9 * night + 0.30 * golden,
    // the horizon is also the colour of the haze that swallows the far hills
    horizon: tri("#3c4a72", "#e6d5bd", "#c6d9e8", g, d),
    zenith: tri("#0e1838", "#4274b8", "#2a69b8", g, d),
    sunColor: tri("#ff7a3c", "#ffb468", "#fff0d2", g, d),
    haze: 0.0001 + 0.00003 * golden + 0.00003 * night,
  };
}
export type Daylight = ReturnType<typeof daylightAt>;

const FULL_VERT = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/** Clouds over the upper half of the sky: azimuth across, height up (stretched so the horizon gets the detail). */
const CLOUD_FRAG = /* glsl */ `
  varying vec2 vUv;
  ${ATM_PARS}
  float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < OCT; i++) { s += a * atmN(p); p = mat2(1.62, 1.18, -1.18, 1.62) * p + 17.1; a *= 0.5; } return s; }
  float cover(vec2 uv) {
    vec2 w = vec2(fbm(uv * 0.9 + 3.1), fbm(uv * 0.9 + 8.7));
    float big = atmN(uv * 0.55 + 2.0);
    return fbm(uv * 1.5 + w * 0.85) * 0.8 + big * 0.32;
  }
  void main() {
    float a = vUv.x * 6.2831853, h = vUv.y * vUv.y;
    float c = sqrt(max(0.0, 1.0 - h * h));
    vec3 d = vec3(cos(a) * c, h, sin(a) * c);
    vec2 uv = d.xz / (h + 0.09) * 0.62;
    float n = cover(uv);
    float dens = smoothstep(0.60, 0.86, n);
    // light travels through the cloud toward the sun: thick parts and undersides stay in shade
    vec2 toSun = normalize(atmSunDir.xz + 1e-4) * 0.085;
    float thick = smoothstep(0.56, 0.95, cover(uv + toSun)) + 0.6 * smoothstep(0.56, 0.95, cover(uv + toSun * 2.4));
    float lit = exp(-thick * 1.25);
    float sd = max(dot(d, atmSunDir), 0.0);
    vec3 sun = mix(atmSunColor, vec3(1.0, 0.98, 0.95), 0.35 * (1.0 - atmMood.x)) * (1.9 + 0.9 * atmMood.x) * smoothstep(-0.14, 0.06, atmSunDir.y);
    vec3 moon = vec3(0.10, 0.13, 0.22) * atmMood.y;
    vec3 shade = mix(atmZenith, atmHorizon, 0.62) * mix(0.92, 0.75, atmMood.x);
    vec3 col = shade + sun * lit * 0.62 + sun * pow(sd, 7.0) * (1.0 - dens * 0.6) * 0.8 + moon * lit;
    // the thin bright rim of a cloud in front of the sun
    col += sun * pow(sd, 24.0) * (1.0 - smoothstep(0.0, 0.5, dens)) * 1.2;
    float alpha = dens * smoothstep(0.0, 0.10, h) * mix(0.94, 0.6, atmMood.y);
    // wisps higher up
    float wisp = smoothstep(0.5, 0.95, fbm(vec2(uv.x * 0.5 + uv.y * 0.3, uv.y * 1.9) + 31.0)) * 0.28 * smoothstep(0.05, 0.3, h);
    col = mix(shade + sun * 0.55, col, alpha / max(alpha + wisp, 1e-3));
    gl_FragColor = vec4(col, max(alpha, wisp));
  }`;

const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    // rotation only: the sky is infinitely far, wherever the camera goes
    vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
    gl_Position = p.xyww; // always at the far plane
  }`;

/** Sky with clouds in a direction. Also what water mirrors. */
export const SKY_GLSL = /* glsl */ `
  uniform sampler2D atmClouds;
  vec4 cloudAt(vec3 d) {
    float az = atan(d.z, d.x) / 6.2831853 + atmMood.w * 0.00016;
    return texture2D(atmClouds, vec2(fract(az), sqrt(clamp(d.y, 0.0, 1.0))));
  }
  vec3 skyWithClouds(vec3 d) {
    vec3 c = atmSky(d);
    vec4 cl = cloudAt(d);
    return mix(c, cl.rgb, cl.a);
  }`;

const SKY_FRAG = /* glsl */ `
  varying vec3 vDir;
  ${ATM_PARS}
  ${SKY_GLSL}
  float h31(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    vec3 col = atmSky(d);
    float sd = max(dot(d, atmSunDir), 0.0);
    #ifndef ENV_ONLY
    // stars and a moon after dark, behind the clouds
    if (atmMood.y > 0.01 && h > 0.0) {
      vec3 p = d * 260.0, cell = floor(p);
      float r = h31(cell);
      float star = step(0.9962, r) * (1.0 - smoothstep(0.0, 0.42, length(fract(p) - 0.5)));
      col += vec3(0.85, 0.9, 1.0) * star * (0.35 + 1.0 * fract(r * 91.7)) * atmMood.y * smoothstep(0.03, 0.3, h);
      vec3 mw = normalize(vec3(0.35, 0.45, -0.82));
      float lane = exp(-pow(dot(d, mw) * 4.5, 2.0));
      col += vec3(0.10, 0.12, 0.19) * lane * (0.4 + 0.9 * atmN(d.xz * 9.0 + d.y * 4.0)) * atmMood.y * 0.55 * smoothstep(0.0, 0.35, h);
      vec3 moonDir = normalize(vec3(-atmSunDir.x, 0.42, -atmSunDir.z));
      float md = max(dot(d, moonDir), 0.0);
      float disc = smoothstep(0.99945, 0.99962, md);
      col += vec3(0.95, 0.96, 1.0) * (disc * (0.8 + 0.35 * atmN(d.xy * 190.0)) * 1.5 + pow(md, 70.0) * 0.16 + pow(md, 900.0) * 0.4) * atmMood.y;
    }
    col += atmSunColor * smoothstep(0.99962, 0.99978, sd) * 22.0 * smoothstep(-0.05, 0.0, atmSunDir.y);
    #endif
    vec4 cl = cloudAt(d);
    col = mix(col, cl.rgb, cl.a);
    // below the horizon: haze over far water, or for reflections and bounce light, the ground
    #ifdef ENV_ONLY
      vec3 ground = mix(vec3(0.16, 0.17, 0.11), vec3(0.012, 0.016, 0.026), atmMood.y) * mix(1.0, 0.8, atmMood.x);
      col = mix(col, ground, smoothstep(0.02, -0.06, h));
      col += vec3(1.0, 0.62, 0.3) * 0.05 * atmMood.y * exp(-abs(h) * 9.0);
    #else
      col = mix(col, atmSky(normalize(vec3(d.x, 0.012, d.z))), smoothstep(0.012, -0.004, h));
    #endif
    gl_FragColor = vec4(col, 1.0);
    #ifndef ENV_ONLY
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #endif
  }`;

const domeMaterial = (env: boolean) => new THREE.ShaderMaterial({
  defines: { NO_ATM_FOG: 1, ...(env ? { ENV_ONLY: 1 } : {}) }, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG,
  side: THREE.BackSide, depthWrite: false, depthTest: !env, fog: false, toneMapped: !env,
});

/** Paints the clouds and works out the light the sky gives, for one set of sky colours. */
function makeSkyBaker(gl: THREE.WebGLRenderer, width: number, octaves: number) {
  const rt = new THREE.WebGLRenderTarget(width, width / 4, { type: THREE.HalfFloatType, depthBuffer: false, wrapS: THREE.RepeatWrapping, generateMipmaps: false });
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadScene = new THREE.Scene(), envScene = new THREE.Scene();
  const cloudMat = new THREE.ShaderMaterial({ defines: { OCT: octaves }, vertexShader: FULL_VERT, fragmentShader: CLOUD_FRAG, depthTest: false, depthWrite: false, toneMapped: false });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), cloudMat);
  quadScene.add(quad);
  const envMat = domeMaterial(true);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12), envMat);
  dome.frustumCulled = false;
  envScene.add(dome);
  const pmrem = new THREE.PMREMGenerator(gl);
  let env: THREE.WebGLRenderTarget | null = null;
  ATM.atmClouds.value = rt.texture;
  return {
    clouds() {
      const old = gl.getRenderTarget(), auto = gl.shadowMap.needsUpdate;
      gl.shadowMap.needsUpdate = false;
      ATM.atmClouds.value = null; // never read the texture being drawn
      gl.setRenderTarget(rt);
      gl.render(quadScene, cam);
      gl.setRenderTarget(old);
      ATM.atmClouds.value = rt.texture;
      gl.shadowMap.needsUpdate = auto;
    },
    light() {
      const auto = gl.shadowMap.needsUpdate, tm = gl.toneMapping;
      gl.shadowMap.needsUpdate = false;
      gl.toneMapping = THREE.NoToneMapping;
      const next = pmrem.fromScene(envScene, 0, 0.1, 10);
      gl.toneMapping = tm;
      gl.shadowMap.needsUpdate = auto;
      env?.dispose();
      env = next;
      return next.texture;
    },
    dispose() { rt.dispose(); env?.dispose(); pmrem.dispose(); cloudMat.dispose(); envMat.dispose(); quad.geometry.dispose(); dome.geometry.dispose(); },
  };
}

/** Lights shine in the ordinary view and in the one the sea mirrors. */
const LIT = new THREE.Layers();
LIT.enableAll();

export function DaylightRig({ light: s, center, radius, cityRadius, sea, shadows, shadowMap, farMap, clouds, cloudShade, lite = false }: {
  light: Daylight; center: { x: number; z: number }; radius: number; cityRadius: number; sea: number; shadows: boolean; shadowMap: number; farMap: number; clouds: number; cloudShade: boolean; /** no reflections: the light of the sky comes from the hemisphere light alone */ lite?: boolean;
}) {
  const { scene, gl, invalidate } = useThree();
  const r = radius;

  // colours reach every shader through one set of shared values
  ATM.atmHorizon.value.copy(s.horizon);
  ATM.atmZenith.value.copy(s.zenith);
  ATM.atmSunDir.value.copy(s.sunDir);
  ATM.atmSunColor.value.copy(s.sunColor);
  ATM.atmMood.value.set(s.golden, s.night, cloudShade ? (0.42 - 0.24 * s.golden) * (1 - s.night) : 0, ATM.atmMood.value.w);
  ATM.atmFog.value.set(s.haze, 0.0026, sea, 0);

  const baker = useMemo(() => makeSkyBaker(gl, clouds, clouds >= 2048 ? 6 : 5), [gl, clouds]);
  useEffect(() => () => baker.dispose(), [baker]);
  // repaint the clouds when the sky changes; the light they give follows a moment later, once it has settled
  const pending = useRef(0);
  useEffect(() => { pending.current = 1; invalidate(); }, [s, baker, invalidate]);
  useEffect(() => { (scene as any).environmentIntensity = s.envI; }, [s, scene]);
  useFrame(() => {
    if (!pending.current) return;
    baker.clouds();
    pending.current = 0;
    scene.environment = lite ? null : baker.light();
  }, -50);
  useEffect(() => {
    const again = () => { pending.current = 1; invalidate(); };
    gl.domElement.addEventListener("webglcontextrestored", again);
    return () => gl.domElement.removeEventListener("webglcontextrestored", again);
  }, [gl, invalidate]);

  // the shadow maps are drawn once and again only when something that casts a shadow changes (see ShadowKeeper)
  useEffect(() => {
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
    return () => { gl.shadowMap.autoUpdate = true; };
  }, [gl]);

  const sun = useRef<THREE.DirectionalLight>(null!);
  const wide = useRef<THREE.DirectionalLight>(null!);
  const target = useMemo(() => new THREE.Object3D(), []);
  useEffect(() => {
    target.position.set(center.x, 0, center.z);
    target.updateMatrixWorld();
    sun.current.target = target;
    if (wide.current) wide.current.target = target;
  }, [center.x, center.z, target, shadows]);
  useEffect(() => {
    // a new map size needs a new render target
    for (const l of [sun.current, wide.current]) if (l) { l.shadow.map?.dispose(); l.shadow.map = null as any; }
    gl.shadowMap.needsUpdate = true;
    invalidate();
  }, [shadowMap, farMap, shadows, gl, invalidate]);

  const dome = useMemo(() => domeMaterial(false), []);
  useEffect(() => () => dome.dispose(), [dome]);

  // without an environment picture, its even glow is added to the hemisphere light instead
  const hemi = useMemo(() => {
    if (!lite) return [s.hemiSky, s.hemiGround, s.hemiI] as const;
    const k = Math.PI * s.envI, I = s.hemiI + k;
    const up = s.hemiSky.clone().multiplyScalar(s.hemiI).add(s.horizon.clone().lerp(s.zenith, 0.42).multiplyScalar(k)).multiplyScalar(1 / I);
    const down = s.hemiGround.clone().multiplyScalar(s.hemiI).add(new THREE.Color(0.16, 0.17, 0.11).lerp(new THREE.Color(0.012, 0.016, 0.026), s.night).multiplyScalar(k)).multiplyScalar(1 / I);
    return [up, down, I] as const;
  }, [s, lite]);
  const at = (d: number) => [center.x + s.dir.x * d, s.dir.y * d, center.z + s.dir.z * d] as [number, number, number];
  const sr = r * 1.42, R = cityRadius;
  return (
    <>
      <primitive object={target} />
      <hemisphereLight layers={LIT} args={[...hemi]} />
      <directionalLight
        layers={LIT} ref={sun} position={at(r * 3)} intensity={s.lightI} color={s.lightColor} castShadow={shadows}
        shadow-mapSize={[shadowMap || 512, shadowMap || 512]} shadow-bias={-0.00035} shadow-normalBias={0.09} shadow-radius={2}
        shadow-camera-left={-sr} shadow-camera-right={sr} shadow-camera-top={sr} shadow-camera-bottom={-sr}
        shadow-camera-near={1} shadow-camera-far={r * 6}
      />
      {shadows && farMap > 0 && (
        <directionalLight
          layers={LIT} ref={wide} position={at(R * 1.9)} intensity={s.lightI} color={s.lightColor} castShadow
          shadow-mapSize={[farMap, farMap]} shadow-bias={-0.0009} shadow-normalBias={0.7} shadow-radius={1.4}
          shadow-camera-left={-R} shadow-camera-right={R} shadow-camera-top={R} shadow-camera-bottom={-R}
          shadow-camera-near={10} shadow-camera-far={R * 4}
        />
      )}
      <mesh material={dome} renderOrder={50} frustumCulled={false} onUpdate={(m) => (m.raycast = () => {})}>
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
