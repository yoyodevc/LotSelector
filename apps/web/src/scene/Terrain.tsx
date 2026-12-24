// The planting of the subdivision itself, and paving for older projects that have no road data.
import { useMemo } from "react";
import type { Block } from "../api";
import type { BuiltMask, P } from "./geo";
import type { Kind, Tree } from "./city/plan";
import { fbm, rng, smooth, type Ground } from "./ground";

const slopeAt = (t: Ground, x: number, z: number) => {
  const e = 1.5;
  return Math.hypot(t.heightAt(x + e, z) - t.heightAt(x - e, z), t.heightAt(x, z + e) - t.heightAt(x, z - e)) / (2 * e);
};

function blockBoxes(blocks: Block[]) {
  return blocks
    .filter((b) => b.lots.length)
    .map((b) => {
      const pts = b.lots.flatMap((l) => l.polygon);
      const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
      return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs), y: Math.min(...b.lots.map((l) => l.elevation)) };
    });
}

/** Older projects without road data: concrete plinths and asphalt around each block, with dashed centre lines in the gaps. */
export function SiteRoads({ blocks }: { blocks: Block[] }) {
  const boxes = useMemo(() => blockBoxes(blocks).sort((a, b) => a.z0 - b.z0), [blocks]);
  const dashes = useMemo(() => {
    const out: [number, number, number][] = [];
    for (let i = 0; i < boxes.length - 1; i++) {
      const gap = boxes[i + 1].z0 - boxes[i].z1;
      if (gap < 6) continue;
      const z = (boxes[i].z1 + boxes[i + 1].z0) / 2;
      const x0 = Math.min(boxes[i].x0, boxes[i + 1].x0) - 6, x1 = Math.max(boxes[i].x1, boxes[i + 1].x1) + 6;
      for (let x = x0; x < x1; x += 6) out.push([x, (boxes[i].y + boxes[i + 1].y) / 2, z]);
    }
    return out;
  }, [boxes]);

  return (
    <group>
      {boxes.map((b, i) => (
        <group key={i}>
          <mesh position={[(b.x0 + b.x1) / 2, b.y + 0.01, (b.z0 + b.z1) / 2]} receiveShadow>
            <boxGeometry args={[b.x1 - b.x0 + 12, 0.1, b.z1 - b.z0 + 12]} />
            <meshStandardMaterial color="#4a4e54" roughness={0.95} />
          </mesh>
          <mesh position={[(b.x0 + b.x1) / 2, b.y + 0.06, (b.z0 + b.z1) / 2]} receiveShadow>
            <boxGeometry args={[b.x1 - b.x0 + 3, 0.1, b.z1 - b.z0 + 3]} />
            <meshStandardMaterial color="#aeb0aa" roughness={0.9} />
          </mesh>
        </group>
      ))}
      {dashes.map(([x, y, z], i) => (
        <mesh key={i} position={[x, y + 0.07, z]}>
          <boxGeometry args={[3, 0.05, 0.25]} />
          <meshStandardMaterial color="#e8e3c8" roughness={0.8} />
        </mesh>
      ))}
    </group>
  );
}

/** Trees and shrubs inside the subdivision: groves on its open edges and palms along its streets. */
export function siteTrees(t: Ground, built: BuiltMask, streetTrees: P[], detail = 2): Tree[] {
  const r = rng(7);
  const out: Tree[] = [];
  const tree = (x: number, z: number, kind: Kind, s: number) => out.push({ x, y: t.heightAt(x, z) - 0.15, z, s, tint: r(), kind, near: detail > 0 || kind === "palm" });
  const want = Math.round(Math.min(260, 90 + (t.halfX + t.halfZ) * 0.35));
  for (let i = 0; i < 6000 && out.length < want; i++) {
    const x = t.cx + (r() * 2 - 1) * t.halfX, z = t.cz + (r() * 2 - 1) * t.halfZ;
    if (!t.inside(x, z, 7)) continue;
    if (built(x, z) || built(x + 3, z) || built(x - 3, z) || built(x, z + 3) || built(x, z - 3)) continue;
    const d = t.outside(x, z);
    if (d < 5 || slopeAt(t, x, z) > 0.7) continue;
    // groves, denser toward the edge so the middle stays open
    const forest = fbm(x * 0.03 + 9, z * 0.03 - 4, 3);
    if (r() > (0.1 + forest * 0.7) * smooth(4, 30, d)) continue;
    const kind: Kind = forest < 0.45 && r() < 0.35 ? "shrub" : r() < 0.14 ? "palm" : r() < 0.06 ? "flame" : r() < 0.35 ? "rain" : "broad";
    tree(x, z, kind, kind === "shrub" ? 0.8 + r() * 0.9 : kind === "palm" ? 0.85 + r() * 0.3 : 0.6 + r() * 0.5);
  }
  // clumps on the open ground between the lots, kept back far enough that no lot is hidden from the south
  const clear = (x: number, z: number) => { for (const d of [4, 9]) for (let a = 0; a < 8; a++) if (built(x + Math.cos(a * 0.785) * d, z + Math.sin(a * 0.785) * d)) return false; return !built(x, z) && !built(x, z - 14) && !built(x - 5, z - 13) && !built(x + 5, z - 13); };
  for (let i = 0, made = 0; i < 5000 && made < 170; i++) {
    const x = t.cx + (r() * 2 - 1) * (t.halfX + 10), z = t.cz + (r() * 2 - 1) * (t.halfZ + 10);
    if (t.outside(x, z) > 16 || fbm(x * 0.045 + 3, z * 0.045 + 7, 2) < 0.5 || !clear(x, z)) continue;
    if (out.some((q) => Math.hypot(q.x - x, q.z - z) < (q.kind === "shrub" ? 2 : 6))) continue;
    const k = r();
    if (k < 0.45) tree(x, z, "shrub", 0.8 + r() * 1.1);
    else tree(x, z, k < 0.49 ? "flame" : k < 0.7 ? "rain" : "broad", 0.5 + r() * 0.4);
    made++;
  }
  for (const [x, z] of streetTrees) tree(x, z, "palm", 0.72 + r() * 0.16);
  return out;
}
