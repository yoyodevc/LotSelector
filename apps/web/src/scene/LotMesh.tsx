import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { Html, Line } from "@react-three/drei";
import * as THREE from "three";
import { formatPrice, type Lot, type Status } from "../api";
import { useStore, lotMatches, fmtM } from "../store";

export const THICKNESS = 0.35;

// status colors match the CSS tokens (--av, --re, --so); hover is a lighter tint of each
const COLORS: Record<Status, { base: string; hover: string }> = {
  available: { base: "#1e9462", hover: "#4cc08c" },
  reserved: { base: "#d9890b", hover: "#f0ae3e" },
  sold: { base: "#78838d", hover: "#a0aab3" },
};

export function centroid(poly: number[][]): [number, number] {
  const n = poly.length;
  return [poly.reduce((s, p) => s + p[0], 0) / n, poly.reduce((s, p) => s + p[1], 0) / n];
}

// lot numbers are painted in Geist Mono; wait for it so the canvas does not bake in a fallback face
let fontReady: Promise<unknown> | null = null;
const waitForFont = () =>
  (fontReady ??= (document.fonts?.load?.('500 64px "Geist Mono"') ?? Promise.resolve()).catch(() => undefined));

/** Top-surface texture: white base (the status color multiplies it), status pattern, painted lot number. */
function makeLotTexture(lot: Lot, w: number, h: number, withLabel: boolean) {
  const px = 12; // texels per meter
  const cw = Math.max(64, Math.min(512, Math.round(w * px))), ch = Math.max(64, Math.min(512, Math.round(h * px)));
  const c = document.createElement("canvas");
  c.width = cw;
  c.height = ch;
  const g = c.getContext("2d")!;
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, cw, ch);
  if (lot.status === "reserved") {
    g.strokeStyle = "rgba(60,30,0,0.26)";
    g.lineWidth = px * 0.35;
    for (let x = -ch; x < cw + ch; x += px * 1.4) {
      g.beginPath();
      g.moveTo(x, ch);
      g.lineTo(x + ch, 0);
      g.stroke();
    }
  } else if (lot.status === "sold") {
    g.fillStyle = "rgba(0,0,0,0.22)";
    for (let y = px * 0.6; y < ch; y += px * 1.2) for (let x = px * 0.6; x < cw; x += px * 1.2) { g.beginPath(); g.arc(x, y, px * 0.18, 0, 7); g.fill(); }
  }
  // setback line 1 m inside the lot edge
  g.strokeStyle = "rgba(0,0,0,0.22)";
  g.setLineDash([px * 0.6, px * 0.4]);
  g.lineWidth = Math.max(1.5, px * 0.08);
  g.strokeRect(px, px, cw - px * 2, ch - px * 2);
  g.setLineDash([]);
  if (withLabel) {
    const size = Math.min(cw, ch) * 0.2;
    g.font = `500 ${size}px "Geist Mono", ui-monospace, monospace`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = "rgba(0,0,0,0.5)";
    g.fillText(lot.lotNumber, cw / 2, ch / 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function LotMeshInner({ lot }: { lot: Lot }) {
  const group = useRef<THREE.Group>(null!);
  const top = useRef<THREE.MeshStandardMaterial>(null!);
  const side = useRef<THREE.MeshStandardMaterial>(null!);
  const selected = useStore((s) => s.selectedId === lot.id);
  const hovered = useStore((s) => s.hoveredId === lot.id);
  const matches = useStore((s) => lotMatches(lot, s.filters));
  const labels = useStore((s) => s.layers.labels);
  // HTML labels always draw over the 3D canvas, so hide the measurement tags while a house sits on the lot
  const houseOn = useStore((s) => s.selectedId === lot.id && s.previewModelId != null);
  const [fontOk, setFontOk] = useState(false);
  useEffect(() => { waitForFont().then(() => setFontOk(true)); }, []);

  const box = useMemo(() => {
    const xs = lot.polygon.map((p) => p[0]), zs = lot.polygon.map((p) => p[1]);
    return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
  }, [lot.polygon]);

  const geometry = useMemo(() => {
    const shape = new THREE.Shape();
    lot.polygon.forEach(([x, z], i) => (i ? shape.lineTo(x, -z) : shape.moveTo(x, -z)));
    const g = new THREE.ExtrudeGeometry(shape, { depth: THICKNESS, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    return g;
  }, [lot.polygon]);

  const texture = useMemo(() => {
    const w = box.maxX - box.minX, h = box.maxZ - box.minZ;
    const t = makeLotTexture(lot, w, h, labels);
    // cap UVs are the shape coordinates (x, -z) in meters; map the lot's bounding box onto 0..1
    t.repeat.set(1 / w, 1 / h);
    t.offset.set(-box.minX / w, -(-box.maxZ) / h);
    return t;
  }, [lot, box, labels, fontOk]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => texture.dispose(), [texture]);

  const outline = useMemo(
    () => [...lot.polygon, lot.polygon[0]].map(([x, z]) => [x, THICKNESS + 0.03, z] as [number, number, number]),
    [lot.polygon],
  );
  const [cx, cz] = useMemo(() => centroid(lot.polygon), [lot.polygon]);

  // dimension lines along the first two edges (frontage, depth), pushed 1.6 m outside the lot
  const dims = useMemo(() => {
    return [0, 1].map((i) => {
      const a = lot.polygon[i], b = lot.polygon[(i + 1) % lot.polygon.length];
      const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
      let nx = -(b[1] - a[1]), nz = b[0] - a[0];
      const l = Math.hypot(nx, nz) || 1;
      nx /= l; nz /= l;
      if ((mx - cx) * nx + (mz - cz) * nz < 0) { nx = -nx; nz = -nz; }
      const o = 1.6, y = THICKNESS + 0.05;
      return {
        pts: [[a[0] + nx * o, y, a[1] + nz * o], [b[0] + nx * o, y, b[1] + nz * o]] as [number, number, number][],
        ticks: [a, b].map((p) => [[p[0] + nx * 0.6, y, p[1] + nz * 0.6], [p[0] + nx * 2.4, y, p[1] + nz * 2.4]] as [number, number, number][]),
        label: [mx + nx * (o + 1.6), y, mz + nz * (o + 1.6)] as [number, number, number],
        text: fmtM(Math.hypot(b[0] - a[0], b[1] - a[1])),
      };
    });
  }, [lot.polygon, cx, cz]);

  const base = new THREE.Color(hovered ? COLORS[lot.status].hover : COLORS[lot.status].base);
  if (!matches) base.lerp(new THREE.Color("#d4d7d3"), 0.8); // filtered out: washed to grey
  const sideColor = base.clone().multiplyScalar(0.72);
  const glow = new THREE.Color(COLORS[lot.status].hover);
  const targetOpacity = matches ? 1 : 0.5;
  const lift = selected ? 0.6 : hovered ? 0.15 : 0;

  useFrame((_, dt) => {
    const k = 1 - Math.pow(0.001, dt);
    group.current.position.y += (lift + lot.elevation - group.current.position.y) * k;
    for (const m of [top.current, side.current]) {
      if (!m) continue;
      m.opacity += (targetOpacity - m.opacity) * k;
      m.transparent = m.opacity < 0.99;
      m.depthWrite = !m.transparent;
    }
    const pulse = selected ? 0.32 + 0.12 * Math.sin(performance.now() / 420) : 0;
    top.current.emissiveIntensity += (pulse - top.current.emissiveIntensity) * k;
  });

  return (
    <group ref={group} position={[0, lot.elevation, 0]}>
      <mesh
        geometry={geometry}
        castShadow={selected}
        receiveShadow
        onClick={(e) => {
          e.stopPropagation();
          useStore.getState().select(selected ? null : lot.id);
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          useStore.getState().hover(lot.id);
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          if (useStore.getState().hoveredId === lot.id) useStore.getState().hover(null);
          document.body.style.cursor = "";
        }}
      >
        <meshStandardMaterial attach="material-0" ref={top} map={texture} color={base} emissive={glow} emissiveIntensity={0} roughness={0.85} />
        <meshStandardMaterial attach="material-1" ref={side} color={sideColor} roughness={0.9} />
      </mesh>
      {(hovered || selected) && (
        <Line points={outline} color={selected ? "#0e5c5a" : "#1b2220"} lineWidth={selected ? 3.5 : 1.5} />
      )}
      {selected &&
        dims.map((d, i) => (
          <group key={i}>
            <Line points={d.pts} color="#1b2220" lineWidth={1.2} />
            {d.ticks.map((t, j) => <Line key={j} points={t} color="#1b2220" lineWidth={1.2} />)}
            {!houseOn && (
              <Html position={d.label} center zIndexRange={[3, 0]} style={{ pointerEvents: "none" }}>
                <div className="dim">{d.text}</div>
              </Html>
            )}
          </group>
        ))}
      {hovered && !selected && (
        <Html position={[cx, THICKNESS + 3.5, cz]} center style={{ pointerEvents: "none" }} zIndexRange={[3, 0]}>
          <div className="tooltip">
            <b>LOT {lot.lotNumber}</b>
            <span>{lot.areaSqm.toLocaleString()} sqm · {formatPrice(lot.price)}</span>
          </div>
        </Html>
      )}
    </group>
  );
}

export const LotMesh = memo(LotMeshInner);
