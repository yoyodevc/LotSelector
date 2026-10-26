import { useMemo, useState } from "react";
import { formatPrice, type Lot, type Status } from "../api";
import { useStore, lotMatches } from "../store";
import { Icon } from "./Icon";

const STATUSES: Status[] = ["available", "reserved", "sold"];

/** Two-thumb range built from two native range inputs, so keyboard and screen readers work. */
function DualRange({ id, label, min, max, step, lo, hi, format, onChange }: {
  id: string; label: string; min: number; max: number; step: number; lo: number; hi: number;
  format: (n: number) => string; onChange: (lo: number, hi: number) => void;
}) {
  const pct = (v: number) => ((v - min) / (max - min || 1)) * 100;
  return (
    <div className="range-field">
      <div className="row">
        <span className="label" id={`${id}-l`}>{label}</span>
        <output htmlFor={`${id}-lo ${id}-hi`}>{format(lo)} to {format(hi)}</output>
      </div>
      <div className="dual">
        <div className="track" />
        <div className="fill" style={{ left: `${pct(lo)}%`, right: `${100 - pct(hi)}%` }} />
        <input id={`${id}-lo`} type="range" min={min} max={max} step={step} value={lo} aria-label={`Minimum ${label}`} style={{ zIndex: lo > min + (max - min) / 2 ? 2 : 1 }}
          onChange={(e) => onChange(Math.min(Number(e.target.value), hi), hi)} />
        <input id={`${id}-hi`} type="range" min={min} max={max} step={step} value={hi} aria-label={`Maximum ${label}`} style={{ zIndex: lo > min + (max - min) / 2 ? 1 : 2 }}
          onChange={(e) => onChange(lo, Math.max(Number(e.target.value), lo))} />
      </div>
    </div>
  );
}

export function FindPanel({ lots }: { lots: Lot[] }) {
  const filters = useStore((s) => s.filters);
  const setFilters = useStore((s) => s.setFilters);
  const resetFilters = useStore((s) => s.resetFilters);
  const [open, setOpen] = useState(() => typeof window !== "undefined" && window.innerWidth >= 720);

  const b = useMemo(() => {
    const ps = lots.map((l) => l.price), as = lots.map((l) => l.areaSqm);
    const round = (n: number, s: number, up: boolean) => (up ? Math.ceil(n / s) * s : Math.floor(n / s) * s);
    return {
      pMin: round(Math.min(...ps), 100000, false), pMax: round(Math.max(...ps), 100000, true),
      aMin: Math.floor(Math.min(...as)), aMax: Math.ceil(Math.max(...as)),
    };
  }, [lots]);

  const count = (s: Status) => lots.filter((l) => l.status === s).length;
  const active = (filters.statuses.length < 3 ? 1 : 0) + (filters.minPrice || filters.maxPrice ? 1 : 0) + (filters.minArea || filters.maxArea ? 1 : 0);
  const matching = lots.filter((l) => lotMatches(l, filters)).length;
  const num = (v: string, d: number) => (v === "" ? d : Number(v));
  // a thumb at the end of the track means "no limit", so it does not hide lots added later
  const bound = (v: number, edge: number) => (v === edge ? "" : String(v));

  const toggle = (s: Status) =>
    setFilters({ statuses: filters.statuses.includes(s) ? filters.statuses.filter((x) => x !== s) : [...filters.statuses, s] });
  const jumpToMatch = () => {
    const first = lots.find((l) => lotMatches(l, filters));
    if (first && filters.search.trim()) useStore.getState().select(first.id);
  };
  const short = (n: number) => (n >= 1e6 ? `₱${(n / 1e6).toFixed(n % 1e6 ? 1 : 0)}M` : formatPrice(n));

  return (
    <section className={`overlay find ${open ? "open" : ""}`} aria-label="Find a lot">
      <div className="find-head">
        <div className="row between">
          <h3>Find a lot</h3>
          <button className="small ghost find-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
            <Icon name="filter" />{open ? "Hide filters" : "Filters"}{active > 0 && <span className="count-badge">{active}</span>}
          </button>
        </div>
        <div className="searchbox">
          <Icon name="search" />
          <input
            id="lot-search"
            type="search"
            aria-label="Search by lot number"
            placeholder="Lot number, e.g. B-07"
            value={filters.search}
            onChange={(e) => setFilters({ search: e.target.value })}
            onKeyDown={(e) => e.key === "Enter" && jumpToMatch()}
          />
        </div>
      </div>
      <div className="find-body">
        <div className="statuslist" role="group" aria-label="Status">
          {STATUSES.map((s) => {
            const on = filters.statuses.includes(s);
            return (
              <label key={s} className={on ? "" : "off"}>
                <input type="checkbox" checked={on} onChange={() => toggle(s)} />
                <span className={`swatch ${s}`} aria-hidden="true" />
                {s}
                <span className="count">{count(s)}</span>
              </label>
            );
          })}
        </div>
        <DualRange id="price" label="Price" min={b.pMin} max={b.pMax} step={50000}
          lo={num(filters.minPrice, b.pMin)} hi={num(filters.maxPrice, b.pMax)} format={short}
          onChange={(lo, hi) => setFilters({ minPrice: bound(lo, b.pMin), maxPrice: bound(hi, b.pMax) })} />
        <DualRange id="area" label="Lot area" min={b.aMin} max={b.aMax} step={1}
          lo={num(filters.minArea, b.aMin)} hi={num(filters.maxArea, b.aMax)} format={(n) => `${n} sqm`}
          onChange={(lo, hi) => setFilters({ minArea: bound(lo, b.aMin), maxArea: bound(hi, b.aMax) })} />
        <div className="find-foot" aria-live="polite">
          <span><b className="num" style={{ color: "var(--ink)" }}>{matching}</b> of {lots.length} lots shown</span>
          <button className="small quiet" onClick={resetFilters}>Clear filters</button>
        </div>
        {matching === 0 && <p className="muted">No lots match. Widen the price or area range, or turn a status back on.</p>}
      </div>
    </section>
  );
}
