// Every tree in the scene. Around the lots they are real models; further out each one is a single card that shows a
// picture of the same model, taken when the scene loads from three heights, so ten thousand trees cost one draw call.
import { useEffect, useMemo } from "react";
import { useThree } from "@react-three/fiber";
import * as THREE from "three";
import { withAtmosphere } from "../atmos";
import { useStore } from "../../store";
import type { Kind, Tree } from "./plan";
import { KINDS, makeLeafTexture, treeGeometry } from "./treeModels";

const LEAF_LIGHT = /* glsl */ `
  {
    // sunlight through the leaves when looking toward the sun
    float thru = pow(max(dot(normalize(vFogVec), atmSunDir), 0.0), 3.0) * smoothstep(-0.05, 0.12, atmSunDir.y);
    totalEmissiveRadiance += diffuseColor.rgb * atmSunColor * (thru * 0.55 + 0.05) * (1.0 - atmMood.y);
  }`;

function leafMaterial(map: THREE.Texture) {
  const m = new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: 0.82, side: THREE.DoubleSide, alphaTest: 0.42 });
  m.defines = { ...m.defines, LEAVES: 1, MATTE: 1 };
  m.onBeforeCompile = (s) => {
    withAtmosphere(s);
    s.vertexShader = s.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
      #ifdef USE_INSTANCING
        // a light breeze, stronger higher up
        float gust = atmMood.w * 1.1 + instanceMatrix[3].x * 0.08 + instanceMatrix[3].z * 0.05;
        transformed.xz += vec2(sin(gust) + 0.4 * sin(gust * 2.7 + position.y), cos(gust * 0.8)) * 0.0011 * position.y * position.y;
        transformed.y += sin(gust * 2.3 + position.x * 1.7) * 0.012 * step(0.05, length(position.xz) - 0.5);
      #endif`).replace("#include <common>", "#include <common>\nuniform vec4 atmMood;");
    s.fragmentShader = s.fragmentShader
      // cards are lit by the shape of the crown, whichever side of the card faces us
      .replace("#include <normal_fragment_begin>", "vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal; float faceDirection = 1.0;")
      .replace("#include <emissivemap_fragment>", LEAF_LIGHT);
  };
  return m;
}

const PITCH = [0.12, 0.62, 1.25]; // heights the pictures are taken from, radians above the horizon
const CELL = 224, BOX: Record<Kind, [number, number]> = { broad: [4.6, 4.9], rain: [4.6, 7.4], flame: [4.6, 7.4], palm: [6.4, 7.4], shrub: [0.6, 1.3] }; // centre height, half size

/** Photographs the models into one texture: a column per kind, a row per height. Colour is stored as its square root. */
function bakePictures(gl: THREE.WebGLRenderer, leaves: THREE.Texture) {
  const W = KINDS.length * CELL, H = PITCH.length * CELL;
  const rt = new THREE.WebGLRenderTarget(W, H, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
  const mat = new THREE.ShaderMaterial({
    uniforms: { map: { value: leaves } }, vertexColors: true, side: THREE.DoubleSide, toneMapped: false,
    vertexShader: "varying vec2 vUv; varying vec3 vC; void main() { vUv = uv; vC = color; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: "uniform sampler2D map; varying vec2 vUv; varying vec3 vC; void main() { vec4 t = texture2D(map, vUv); if (t.a < 0.45) discard; gl_FragColor = vec4(sqrt(t.rgb * vC), 1.0); }",
  });
  const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100), mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
  scene.add(mesh);
  const old = gl.getRenderTarget(), redraw = gl.shadowMap.needsUpdate, auto = gl.autoClear, color = gl.getClearColor(new THREE.Color()), alpha = gl.getClearAlpha();
  gl.shadowMap.needsUpdate = false;
  gl.setRenderTarget(rt);
  gl.setClearColor(new THREE.Color(0.36, 0.42, 0.24), 0);
  gl.clear();
  gl.autoClear = false;
  KINDS.forEach((k, i) => {
    mesh.geometry = treeGeometry(k, 3, 1.5);
    const [cy, h] = BOX[k];
    PITCH.forEach((a, j) => {
      cam.left = cam.bottom = -h; cam.right = cam.top = h; cam.updateProjectionMatrix();
      cam.position.set(0, cy + Math.sin(a) * 40, Math.cos(a) * 40);
      cam.lookAt(0, cy, 0);
      rt.viewport.set(i * CELL, j * CELL, CELL, CELL); rt.scissor.set(i * CELL, j * CELL, CELL, CELL); rt.scissorTest = true;
      gl.setRenderTarget(rt);
      gl.render(scene, cam);
    });
    mesh.geometry.dispose();
  });
  gl.setRenderTarget(old);
  gl.setClearColor(color, alpha);
  gl.autoClear = auto;
  gl.shadowMap.needsUpdate = redraw;
  mat.dispose();
  return rt;
}

const CARD_VERT = /* glsl */ `
  attribute vec4 iTree; attribute vec3 iLook; // position and size, kind, tint, mirrored
  varying vec2 vCard; varying vec3 vPick;
  vec3 card(vec2 q) {
    float k = iLook.x, cy = k < 0.5 ? 4.6 : k < 2.5 ? 4.6 : k < 3.5 ? 6.4 : 0.6, h = k < 0.5 ? 4.9 : k < 3.5 ? 7.4 : 1.3;
    vec3 c = iTree.xyz + vec3(0.0, cy * iTree.w, 0.0), d = normalize(cameraPosition - c);
    vec3 r = normalize(vec3(d.z, 0.0, -d.x) + vec3(1e-5, 0.0, 0.0)), u = cross(d, r);
    float a = asin(clamp(d.y, -1.0, 1.0));
    vCard = vec2(q.x * iLook.z, q.y) * 0.5 + 0.5;
    vPick = vec3(k, a < 0.36 ? 0.0 : a < 0.92 ? 1.0 : 2.0, iLook.y);
    return c + (r * q.x + u * q.y) * h * iTree.w;
  }`;
const CARD_UV = /* glsl */ `vec2 cuv = (vPick.xy + clamp(vCard, 0.012, 0.988)) / vec2(${KINDS.length}.0, ${PITCH.length}.0);`;

function cardMaterials(atlas: THREE.Texture) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.9 });
  m.defines = { ...m.defines, LEAVES: 1, MATTE: 1 };
  m.onBeforeCompile = (s) => {
    withAtmosphere(s);
    s.uniforms.tTrees = { value: atlas };
    s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>\n${CARD_VERT}`).replace("#include <begin_vertex>", "vec3 transformed = card(position.xy);");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform sampler2D tTrees; varying vec2 vCard; varying vec3 vPick;")
      .replace("#include <color_fragment>", `
        ${CARD_UV}
        vec4 pic = texture2D(tTrees, cuv);
        // smaller on screen means softer edges: keep the crown full instead of letting it thin out
        float soft = clamp(fwidth(vCard.x) * 40.0, 0.0, 1.0);
        if (pic.a < mix(0.5, 0.26, soft)) discard;
        diffuseColor.rgb = pic.rgb * pic.rgb / max(pic.a * pic.a, 0.25);
        diffuseColor.rgb *= mix(vec3(0.74, 0.74, 0.80), vec3(1.10, 0.96, 0.92), vPick.z);`)
      .replace("#include <normal_fragment_begin>", `
        vec2 q = vec2(vCard.x, vCard.y) * 2.0 - 1.0; q *= 1.05;
        vec3 normal = normalize(vec3(q.x, q.y * 0.9 + 0.12, sqrt(max(0.06, 1.0 - dot(q, q)))));
        vec3 nonPerturbedNormal = normal; float faceDirection = 1.0;`)
      .replace("#include <emissivemap_fragment>", LEAF_LIGHT);
  };
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.onBeforeCompile = (s) => {
    s.uniforms.tTrees = { value: atlas };
    s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>\n${CARD_VERT}`).replace("#include <begin_vertex>", "vec3 transformed = card(position.xy);");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nuniform sampler2D tTrees; varying vec2 vCard; varying vec3 vPick;")
      .replace("#include <map_fragment>", `${CARD_UV}\nif (texture2D(tTrees, cuv).a < 0.4) discard;`);
  };
  return { m, depth };
}

/** Trees further out, one card each. */
function Cards({ trees, leaves, shadows }: { trees: Tree[]; leaves: THREE.Texture; shadows: boolean }) {
  const { gl, invalidate } = useThree();
  const atlas = useMemo(() => bakePictures(gl, leaves), [gl, leaves]);
  const mats = useMemo(() => cardMaterials(atlas.texture), [atlas]);
  useEffect(() => () => { mats.m.dispose(); mats.depth.dispose(); atlas.dispose(); }, [mats, atlas]);
  const mesh = useMemo(() => {
    const g = new THREE.InstancedBufferGeometry(), n = trees.length;
    g.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const t = new Float32Array(n * 4), l = new Float32Array(n * 3);
    trees.forEach((q, i) => { t.set([q.x, q.y, q.z, q.s], i * 4); l.set([KINDS.indexOf(q.kind), q.tint, (q.tint * 97) % 1 < 0.5 ? 1 : -1], i * 3); });
    g.setAttribute("iTree", new THREE.InstancedBufferAttribute(t, 4));
    g.setAttribute("iLook", new THREE.InstancedBufferAttribute(l, 3));
    g.instanceCount = n;
    const m = new THREE.Mesh(g, mats.m);
    m.customDepthMaterial = mats.depth;
    m.frustumCulled = false;
    m.receiveShadow = true;
    m.raycast = () => {};
    return m;
  }, [trees, mats]);
  useEffect(() => { mesh.castShadow = shadows; invalidate(); }, [mesh, shadows, invalidate]);
  useEffect(() => () => mesh.geometry.dispose(), [mesh]);
  return <primitive object={mesh} />;
}

/** Trees around the lots, as models: a few variants of each kind. */
function Models({ trees, leaves, light, shadows }: { trees: Tree[]; leaves: THREE.Texture; light: boolean; shadows: boolean }) {
  const material = useMemo(() => leafMaterial(leaves), [leaves]);
  useEffect(() => () => material.dispose(), [material]);
  const meshes = useMemo(() => {
    const out: THREE.InstancedMesh[] = [], o = new THREE.Object3D(), c = new THREE.Color();
    for (const kind of KINDS) {
      const own = trees.filter((t) => t.kind === kind), variants = light || kind === "flame" || kind === "shrub" ? 1 : 2;
      for (let v = 0; v < variants; v++) {
        const list = own.filter((_, i) => i % variants === v);
        if (!list.length) continue;
        const m = new THREE.InstancedMesh(treeGeometry(kind, 3 + v * 5, light ? 0.55 : 1), material, list.length);
        list.forEach((t, i) => {
          o.position.set(t.x, t.y, t.z); o.rotation.y = t.tint * 40; o.scale.set(t.s, t.s * (0.92 + ((t.tint * 31) % 1) * 0.18), t.s); o.updateMatrix();
          m.setMatrixAt(i, o.matrix);
          m.setColorAt(i, c.setRGB(0.82 + t.tint * 0.34, 0.88 + t.tint * 0.2, 0.80 + t.tint * 0.16));
        });
        m.computeBoundingSphere();
        m.receiveShadow = true;
        m.raycast = () => {};
        out.push(m);
      }
    }
    return out;
  }, [trees, material, light]);
  useEffect(() => { for (const m of meshes) m.castShadow = shadows; }, [meshes, shadows]);
  useEffect(() => () => { for (const m of meshes) { m.geometry.dispose(); m.dispose(); } }, [meshes]);
  return <>{meshes.map((m) => <primitive key={m.uuid} object={m} />)}</>;
}

export function Trees({ near, far, light, share }: { near: Tree[]; far: Tree[]; light: boolean; share: number }) {
  const show = useStore((s) => s.layers.trees);
  const leaves = useMemo(() => makeLeafTexture(light ? 512 : 1024), [light]);
  useEffect(() => () => leaves.dispose(), [leaves]);
  // slower machines draw every second or third far tree
  const some = useMemo(() => (share >= 1 ? far : far.filter((t) => (t.tint * 53) % 1 < share)), [far, share]);
  return (
    <group visible={show}>
      <Models trees={near} leaves={leaves} light={light} shadows />
      {some.length > 0 && <Cards trees={some} leaves={leaves} shadows />}
    </group>
  );
}
