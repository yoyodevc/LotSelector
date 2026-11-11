// Light for the site model: one sun that follows the chosen hour, soft sky fill, and a plain paper-to-sky backdrop.
// The old sky dome shader, stars, moon phase, clouds and the live clock are gone.
import { useEffect, useMemo, useRef } from "react";
import { useThree } from "@react-three/fiber";
import * as THREE from "three";
import { siteTime, skyDir, sunPosition } from "./celestial";
import { smooth } from "./ground";

const deg = Math.PI / 180;
const mix = (a: string, b: string, t: number) => new THREE.Color(a).lerp(new THREE.Color(b), t);

/** Everything the scene needs to know about the light at a local hour (0..24) at the site. */
export function daylightAt(hour: number) {
  const sun = sunPosition(siteTime(hour));
  const alt = sun.alt / deg;
  const day = smooth(-6, 10, alt); // 0 after dusk, 1 in full daylight
  const golden = smooth(-4, 3, alt) * (1 - smooth(6, 22, alt)); // low sun, warm light
  const dir = new THREE.Vector3(...skyDir(sun));
  // after sunset a cool light from the same side keeps the lots readable
  if (dir.y < 0.6) { dir.y = 0.6; dir.normalize(); }
  return {
    day, golden, night: 1 - smooth(-6, 3, alt), dir,
    lightI: 2.1 + 0.4 * smooth(-3, 14, alt),
    lightColor: alt > -2 ? mix("#ffb26b", "#fff4e2", smooth(2, 30, alt)) : new THREE.Color("#a9bcff"),
    hemiSky: mix("#7f8fb5", "#f2f5fb", day).lerp(new THREE.Color("#ffd9b8"), golden * 0.35),
    hemiGround: mix("#4a5560", "#8c9479", day),
    hemiI: 0.62 + 0.5 * (1 - day),
    // the table and the horizon: warm paper by day, like the panels around the map
    horizon: mix("#77839b", "#efede7", day).lerp(new THREE.Color("#f1d9bd"), golden * 0.6),
    zenith: mix("#4a5878", "#cfdde6", day).lerp(new THREE.Color("#b9c4dc"), golden * 0.4),
  };
}
export type Daylight = ReturnType<typeof daylightAt>;

export function DaylightRig({ light: s, center, radius, shadows, shadowMap }: { light: Daylight; center: { x: number; z: number }; radius: number; shadows: boolean; shadowMap: number }) {
  const { scene, gl, invalidate } = useThree();
  const r = radius;

  useEffect(() => {
    scene.background = s.horizon.clone();
    if (scene.fog) (scene.fog as THREE.Fog).color.copy(s.horizon);
    (scene as any).environmentIntensity = 0.55 + 0.45 * s.day;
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
    uniforms: { horizon: { value: new THREE.Color() }, zenith: { value: new THREE.Color() } },
    vertexShader: `varying float vY; void main(){ vY = normalize(position).y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform vec3 horizon; uniform vec3 zenith; varying float vY;
      void main(){ gl_FragColor = vec4(mix(horizon, zenith, smoothstep(0.02, 0.55, vY)), 1.0);
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false,
  }), []);
  dome.uniforms.horizon.value.copy(s.horizon);
  dome.uniforms.zenith.value.copy(s.zenith);

  const size = shadows ? shadowMap : 512;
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
        shadow-bias={-0.0005}
        shadow-normalBias={0.05}
        shadow-camera-left={-r * 1.2}
        shadow-camera-right={r * 1.2}
        shadow-camera-top={r * 1.2}
        shadow-camera-bottom={-r * 1.2}
        shadow-camera-near={r * 0.5}
        shadow-camera-far={r * 5}
      />
      <mesh material={dome} position={[center.x, 0, center.z]} renderOrder={-10} frustumCulled={false}>
        <sphereGeometry args={[3000, 24, 12]} />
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
