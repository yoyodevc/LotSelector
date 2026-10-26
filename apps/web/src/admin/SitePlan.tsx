import { useMemo, useRef, useState } from "react";
import { formatPrice, type Lot, type Project } from "../api";
import { StatusBadge, fmtNum } from "./ui";

type Row = Lot & { blockName: string };

const centroid = (p: number[][]) => {
  let a = 0, cx = 0, cz = 0;
  p.forEach(([x1, z1], i) => {
    const [x2, z2] = p[(i + 1) % p.length];
    const f = x1 * z2 - x2 * z1;
    a += f; cx += (x1 + x2) * f; cz += (z1 + z2) * f;
  });
  if (!a) return [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length];
  return [cx / (3 * a), cz / (3 * a)];
};

/** Top-down plan of every lot, coloured and patterned by status. Click or Enter opens the lot. */
export function SitePlan({ project, rows, visible, selected, onOpen }: {
  project: Project; rows: Row[]; visible: Set<number>; selected: Set<number>; onOpen: (id: number) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ row: Row; x: number; y: number } | null>(null);

  const view = useMemo(() => {
    const pts = [...rows.flatMap((r) => r.polygon), ...(project.roads ?? []).flatMap((r) => r.points), ...(project.amenities ?? []).flatMap((a) => a.polygon)];
    if (!pts.length) return null;
    const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
    const m = Math.max(maxX - minX, maxZ - minZ) * 0.04 + 4;
    return { x: minX - m, z: minZ - m, w: maxX - minX + m * 2, h: maxZ - minZ + m * 2 };
  }, [rows, project]);

  if (!view) return null;
  const u = view.w / 100; // one hundredth of the plan width, for strokes and type
  const show = (row: Row, el: Element) => {
    const box = wrap.current!.getBoundingClientRect(), r = el.getBoundingClientRect();
    setTip({ row, x: r.left + r.width / 2 - box.left, y: r.top - box.top });
  };

  return (
    <div className="plan" ref={wrap} onMouseLeave={() => setTip(null)}>
      <svg viewBox={`${view.x} ${view.z} ${view.w} ${view.h}`} role="group" aria-label={`Site plan of ${project.name}`} style={{ aspectRatio: `${view.w} / ${view.h}` }}>
        <defs>
          <pattern id="plan-grid" width="10" height="10" patternUnits="userSpaceOnUse"><path d="M10 0H0V10" className="plan-gridline" strokeWidth={u * 0.08} /></pattern>
        </defs>
        <rect x={view.x} y={view.z} width={view.w} height={view.h} fill="url(#plan-grid)" />
        {(project.amenities ?? []).map((a) => (
          <g key={a.id} className="plan-amenity">
            <polygon points={a.polygon.map((p) => p.join(",")).join(" ")} strokeWidth={u * 0.15} />
            {(() => { const [cx, cz] = centroid(a.polygon); return <text x={cx} y={cz} fontSize={u * 1.2} textAnchor="middle" dominantBaseline="middle">{a.name}</text>; })()}
          </g>
        ))}
        {(project.roads ?? []).map((r) => (
          <g key={r.id} className="plan-road">
            <polyline points={r.points.map((p) => p.join(",")).join(" ")} strokeWidth={r.widthM} />
            <polyline className="plan-road-mid" points={r.points.map((p) => p.join(",")).join(" ")} strokeWidth={u * 0.12} strokeDasharray={`${u} ${u}`} />
            {r.points.length >= 2 && (() => {
              const [a, b] = [r.points[0], r.points[r.points.length - 1]];
              const ang = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
              const flip = ang > 90 || ang < -90 ? ang + 180 : ang;
              const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
              return <text x={mx} y={mz} fontSize={u * 1.5} textAnchor="middle" dominantBaseline="middle" transform={`rotate(${flip} ${mx} ${mz})`}>{r.name.toUpperCase()}</text>;
            })()}
          </g>
        ))}
        {rows.map((r) => {
          const [cx, cz] = centroid(r.polygon);
          const dim = !visible.has(r.id);
          return (
            <g key={r.id} className={`plan-lot ${r.status}${dim ? " faded" : ""}${selected.has(r.id) ? " sel" : ""}`}
              tabIndex={dim ? -1 : 0} role="button" aria-label={`Lot ${r.lotNumber}, ${r.blockName}, ${r.status}, ${formatPrice(r.price)}`}
              onClick={() => onOpen(r.id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(r.id); } }}
              onMouseEnter={(e) => show(r, e.currentTarget)} onFocus={(e) => show(r, e.currentTarget)} onBlur={() => setTip(null)}>
              <polygon points={r.polygon.map((p) => p.join(",")).join(" ")} strokeWidth={u * 0.18} />
              <text x={cx} y={cz} fontSize={Math.min(u * 1.9, 3.4)} textAnchor="middle" dominantBaseline="middle">{r.lotNumber}</text>
            </g>
          );
        })}
      </svg>
      {tip && (
        <div className="plan-tip" style={{ left: tip.x, top: tip.y }} role="presentation">
          <b className="mono">Lot {tip.row.lotNumber}</b><span className="muted"> · {tip.row.blockName}</span>
          <div className="plan-tip-row"><StatusBadge status={tip.row.status} size="sm" /><span className="num">{fmtNum(tip.row.areaSqm)} sqm</span></div>
          <div className="num plan-tip-price">{formatPrice(tip.row.price)}</div>
        </div>
      )}
    </div>
  );
}

export function PlanLegend({ counts }: { counts: Record<string, number> }) {
  return (
    <div className="legend" aria-label="Legend">
      {(["available", "reserved", "sold"] as const).map((s) => (
        <span key={s} className="legend-item"><span className={`legend-sw ${s}`} aria-hidden="true" />{s[0].toUpperCase() + s.slice(1)}<b className="num">{counts[s] ?? 0}</b></span>
      ))}
      <span className="legend-item"><span className="legend-sw road" aria-hidden="true" />Road</span>
      <span className="legend-hint">Click a lot to edit it</span>
    </div>
  );
}
