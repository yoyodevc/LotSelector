import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Sky, Stars } from "@react-three/drei";
import * as THREE from "three";
import { useStore } from "../store";
import { moonPosition, siteTime, skyDir, sunPosition } from "./celestial";
import { LOW_POWER } from "./quality";

const deg = Math.PI / 180;
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mix = (a: string, b: string, t: number) => new THREE.Color(a).lerp(new THREE.Color(b), t);

/** The moment the scene shows: the real clock (refreshed every 20 s), or today at the chosen local hour. */
export function useSceneTime() {
  const time = useStore((s) => s.time);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!time.live) return;
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 20000);
    return () => clearInterval(id);
  }, [time.live]);
  return time.live ? now : siteTime(time.hour, now);
}

/** Everything that depends on the sun and moon: sky dome, stars, moon with its real phase, clouds, light and fog. */
export function SkySystem({ center, radius }: { center: { x: number; z: number }; radius: number }) {
  const date = useSceneTime();
  const { scene, camera, gl } = useThree();
  const r = radius;

  // Preload: sky, stars and moon start visible so their shaders compile and upload once, up front.
  // After that they are only toggled with `visible`, so scrubbing day to night never hitches.
  const [warm, setWarm] = useState(true);
  useEffect(() => {
    gl.compile(scene, camera);
    let f2 = 0;
    const f1 = requestAnimationFrame(() => { f2 = requestAnimationFrame(() => setWarm(false)); });
    return () => { cancelAnimationFrame(f1); cancelAnimationFrame(f2); };
  }, [gl, scene, camera]);

  const s = useMemo(() => {
    const sun = sunPosition(date), moon = moonPosition(date);
    const sunDir = new THREE.Vector3(...skyDir(sun));
    const moonDir = new THREE.Vector3(...skyDir(moon));
    const alt = sun.alt / deg;
    const day = smooth(-6, 10, alt); // 0 at the end of civil twilight, 1 in full daylight
    const golden = smooth(-4, 3, alt) * (1 - smooth(6, 22, alt)); // low sun, warm light
    const sunI = 2.5 * smooth(-1, 12, alt);
    const moonI = 0.45 * moon.illum * smooth(-1, 10, moon.alt / deg) * (1 - day);
    const useSun = sunI >= moonI;
    return {
      sun, moon, sunDir, moonDir, day, golden,
      lightDir: useSun ? sunDir : moonDir,
      lightI: Math.max(sunI, moonI),
      lightColor: useSun ? mix("#ffb26b", "#fff4e2", smooth(2, 30, alt)) : new THREE.Color("#a9bcff"),
      hemiSky: mix("#1d2a48", "#eef3ff", day).lerp(new THREE.Color("#ffd9b8"), golden * 0.35),
      hemiGround: mix("#141a14", "#6f7a5e", day),
      hemiI: 0.26 + 0.3 * day, // never fully dark: buyers still need to read the lots at night
      fog: mix("#0e1526", "#dde6ea", day).lerp(new THREE.Color("#ecc9a6"), golden * 0.55),
      showSky: alt > -12,
      showStars: alt < -4,
      cloudTint: mix("#2e3548", "#ffffff", day).lerp(new THREE.Color("#ffc7a1"), golden * 0.6),
      cloudOpacity: 0.55 + 0.35 * day,
    };
  }, [date]);

  // fog, background and image-based light follow the sky
  useEffect(() => {
    if (scene.fog) (scene.fog as THREE.Fog).color.copy(s.fog);
    scene.background = s.fog.clone();
    (scene as any).environmentIntensity = 0.22 + 0.78 * s.day;
  }, [s, scene]);

  const light = useRef<THREE.DirectionalLight>(null!);
  const target = useMemo(() => new THREE.Object3D(), []);
  useEffect(() => {
    target.position.set(center.x, 0, center.z);
    target.updateMatrixWorld();
    light.current.target = target;
  }, [center.x, center.z, target]);
  const lp = s.lightDir.clone().multiplyScalar(r * 2.2).add(new THREE.Vector3(center.x, 0, center.z));

  return (
    <>
      <primitive object={target} />
      <hemisphereLight args={[s.hemiSky, s.hemiGround, s.hemiI]} />
      <directionalLight
        ref={light}
        position={[lp.x, Math.max(lp.y, 5), lp.z]}
        intensity={s.lightI}
        color={s.lightColor}
        castShadow
        shadow-mapSize={LOW_POWER ? [2048, 2048] : [4096, 4096]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.04}
        shadow-camera-left={-r * 1.6}
        shadow-camera-right={r * 1.6}
        shadow-camera-top={r * 1.6}
        shadow-camera-bottom={-r * 1.6}
        shadow-camera-far={r * 6}
      />
      <group visible={warm || s.showSky}>
        <Sky
          distance={3600}
          sunPosition={s.sunDir.clone().multiplyScalar(1000).toArray() as [number, number, number]}
          turbidity={5 + s.golden * 4}
          rayleigh={1.2 + s.golden * 1.8 + (1 - s.day) * 1.5}
          mieCoefficient={0.004}
          mieDirectionalG={0.82}
        />
      </group>
      <group visible={warm || s.showStars}>
        <Stars radius={2700} depth={250} count={LOW_POWER ? 3000 : 6000} factor={10} saturation={0} fade speed={0} />
      </group>
      <Moon dir={s.moonDir} sunDir={s.sunDir} day={s.day} warm={warm} />
      <Clouds center={center} radius={r} tint={s.cloudTint} opacity={s.cloudOpacity} />
    </>
  );
}

/** Moon disc lit from the sun's real direction, so its phase matches the date. Drawn larger than life (x3) to read on screen. */
function Moon({ dir, sunDir, day, warm }: { dir: THREE.Vector3; sunDir: THREE.Vector3; day: number; warm: boolean }) {
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { sunDir: { value: new THREE.Vector3() }, fade: { value: 1 } },
        vertexShader: `varying vec3 vN; void main(){ vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: `uniform vec3 sunDir; uniform float fade; varying vec3 vN;
          void main(){
            float lit = smoothstep(-0.04, 0.08, dot(normalize(vN), normalize(sunDir)));
            // faint maria so the full moon is not a flat disc
            float m = 0.88 + 0.12 * sin(vN.x * 9.0) * sin(vN.y * 7.0 + 1.3);
            vec3 c = mix(vec3(0.06,0.07,0.1), vec3(0.95,0.94,0.88) * m, lit);
            gl_FragColor = vec4(c, fade);
          }`,
        transparent: true,
        depthWrite: false,
      }),
    [],
  );
  material.uniforms.sunDir.value.copy(sunDir);
  // by day the moon fades into the blue like the real one
  material.uniforms.fade.value = 1 - day * 0.75;
  const dist = 2500, size = dist * Math.tan(0.26 * deg) * 3;
  return (
    <mesh visible={warm || dir.y >= -0.03} position={dir.clone().multiplyScalar(dist)} material={material} renderOrder={-1}>
      <sphereGeometry args={[size, 32, 16]} />
    </mesh>
  );
}

/** Soft puff texture drawn once on a canvas: several overlapping radial gradients. */
function makePuffTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d")!;
  const blob = (x: number, y: number, rr: number, a: number) => {
    const grd = g.createRadialGradient(x, y, 0, x, y, rr);
    grd.addColorStop(0, `rgba(255,255,255,${a})`);
    grd.addColorStop(0.6, `rgba(255,255,255,${a * 0.45})`);
    grd.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grd;
    g.beginPath();
    g.arc(x, y, rr, 0, Math.PI * 2);
    g.fill();
  };
  blob(128, 140, 110, 0.55);
  blob(90, 128, 70, 0.5);
  blob(160, 118, 80, 0.5);
  blob(125, 100, 60, 0.45);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Fair-weather cumulus on a ring around the site, so they sit above the horizon in the views a buyer actually uses
 *  (the camera always looks down at the plan). The ring turns slowly, like clouds crossing the sky. */
function Clouds({ center, radius, tint, opacity }: { center: { x: number; z: number }; radius: number; tint: THREE.Color; opacity: number }) {
  const group = useRef<THREE.Group>(null!);
  const material = useMemo(() => new THREE.SpriteMaterial({ map: makePuffTexture(), transparent: true, depthWrite: false, fog: false }), []);
  material.color.copy(tint);
  material.opacity = opacity;

  const clouds = useMemo(() => {
    let s = 91;
    const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    return Array.from({ length: 26 }, (_, i) => {
      const n = 6 + Math.floor(r() * 6), size = 90 + r() * 120;
      const a = (i / 26) * Math.PI * 2 + r() * 0.2, d = radius * (6 + r() * 6);
      return {
        x: Math.cos(a) * d, z: Math.sin(a) * d, y: 140 + r() * 220,
        puffs: Array.from({ length: n }, () => ({ dx: (r() - 0.5) * size * 1.8, dy: (r() - 0.3) * size * 0.25, dz: (r() - 0.5) * size * 0.8, s: size * (0.6 + r() * 0.7) })),
      };
    });
  }, [radius]);

  useFrame((_, dt) => {
    group.current.rotation.y += dt * 0.0025;
  });

  return (
    <group ref={group} position={[center.x, 0, center.z]}>
      {clouds.map((c, i) => (
        <group key={i} position={[c.x, c.y, c.z]}>
          {c.puffs.map((p, j) => (
            <sprite key={j} material={material} position={[p.dx, p.dy, p.dz]} scale={[p.s, p.s * 0.62, 1]} />
          ))}
        </group>
      ))}
    </group>
  );
}
