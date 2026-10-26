import { useMemo, useRef, useState } from "react";

type P = [number, number];
const snap = (n: number) => Math.round(n * 2) / 2; // 0.5 m grid

function distToSeg(p: P, a: P, b: P) {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dz));
}

/** Top-down editor: click to add a point, drag a point to move it, double-click a point to remove it. */
export function PolygonEditor({ points, onChange, others }: { points: P[]; onChange: (p: P[]) => void; others: number[][][] }) {
  const svg = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<number | null>(null);

  // fixed view so the canvas does not rescale while you drag
  const view = useMemo(() => {
    // editing an existing lot: zoom to it (with neighbours visible around it); new lot: show the whole site
    const all = points.length >= 3 ? [...points, ...points.map((p) => [p[0] - 18, p[1] - 18] as P), ...points.map((p) => [p[0] + 18, p[1] + 18] as P)] : [...others.flat(), ...points];
    const xs = all.map((p) => p[0]), zs = all.map((p) => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
    const m = Math.max(maxX - minX, maxZ - minZ) * 0.06;
    return { x: minX - m, z: minZ - m, w: maxX - minX + m * 2, h: maxZ - minZ + m * 2 };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const toSite = (e: React.PointerEvent | React.MouseEvent): P => {
    const s = svg.current!;
    const pt = s.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    const r = pt.matrixTransform(s.getScreenCTM()!.inverse());
    return [snap(r.x), snap(r.y)];
  };

  const add = (e: React.MouseEvent) => {
    const p = toSite(e);
    // insert on the nearest edge when the click is close to one, otherwise append
    let best = -1, bestD = view.w * 0.03;
    points.forEach((a, i) => {
      const d = distToSeg(p, a, points[(i + 1) % points.length]);
      if (points.length >= 2 && d < bestD) { best = i; bestD = d; }
    });
    const next = [...points];
    next.splice(best >= 0 ? best + 1 : points.length, 0, p);
    onChange(next);
  };

  const r = view.w / 90;
  return (
    <div className="polyedit">
      <svg
        ref={svg}
        role="img"
        aria-label={`Lot shape with ${points.length} corners`}
        viewBox={`${view.x} ${view.z} ${view.w} ${view.h}`}
        onClick={add}
        onPointerMove={(e) => drag !== null && onChange(points.map((p, i) => (i === drag ? toSite(e) : p)))}
        onPointerUp={() => setDrag(null)}
        onPointerLeave={() => setDrag(null)}
      >
        {others.map((poly, i) => (
          <polygon key={i} className="pe-other" points={poly.map((p) => p.join(",")).join(" ")} strokeWidth={r / 4} />
        ))}
        {points.length >= 2 && (
          <polygon className="pe-shape" points={points.map((p) => p.join(",")).join(" ")} strokeWidth={r / 2} />
        )}
        {points.map((p, i) => (
          <g key={i}>
            <circle
              className="pe-pt" cx={p[0]} cy={p[1]} r={r} strokeWidth={r / 3}
              onPointerDown={(e) => { e.stopPropagation(); (e.target as Element).setPointerCapture?.(e.pointerId); setDrag(i); }}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => { e.stopPropagation(); if (points.length > 3) onChange(points.filter((_, j) => j !== i)); }}
            />
            <text x={p[0] + r * 1.4} y={p[1] - r * 1.2} className="pe-num" fontSize={r * 1.6}>{i + 1}</text>
          </g>
        ))}
      </svg>
      <p className="pe-help">Click to add a corner (near an edge it is inserted there). Drag a corner to move it, double-click to remove it. Grey shapes are the other lots. Points snap to 0.5 m.</p>
    </div>
  );
}
