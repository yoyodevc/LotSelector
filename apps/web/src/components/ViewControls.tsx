import { useEffect, useRef, useState } from "react";
import { useStore, SKY_PRESETS, type Layers, type Tier } from "../store";
import { Icon } from "./Icon";
import { LOW_POWER, rememberDetail } from "../scene/quality";
import { SITE, fmtSiteTime, siteTime, sunPosition, sunTimes } from "../scene/celestial";

const LAYER_LABELS: [keyof Layers, string][] = [
  ["labels", "Lot numbers and street names"],
  ["houses", "Houses on sold and reserved lots"],
  ["trees", "Trees"],
  ["grass", "Grass detail"],
];
const TIERS: [Tier, string][] = [[0, "Low"], [1, "Medium"], [2, "High"]];

/** The visitor's own choice: kept for the next visit, and the scene is made again when it needs more or less in it. */
function chooseDetail(t: Tier) {
  const s = useStore.getState(), d = LOW_POWER ? (Math.min(1, t) as Tier) : t;
  rememberDetail(d);
  s.setTier(t);
  if (s.detail !== d) s.setDetail(d);
}

export function ViewControls() {
  const selectedId = useStore((s) => s.selectedId);
  const layers = useStore((s) => s.layers);
  const hour = useStore((s) => s.hour);
  const tier = useStore((s) => s.tier);
  const { requestView, toggleLayer } = useStore.getState();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", close);
    };
  }, [open]);

  return (
    <div className="overlay viewctl" role="toolbar" aria-label="View" ref={ref}>
      <button className="quiet" title="Reset to the whole site" aria-label="Overview, reset view" onClick={() => requestView("overview")}><Icon name="overview" /><span className="lbl">Overview</span></button>
      <button className="quiet" title="From above, north up" aria-label="Plan view" onClick={() => requestView("top")}><Icon name="plan" /><span className="lbl">Plan</span></button>
      <button className="quiet" title="Close in on the selected lot" aria-label="Lot view" onClick={() => requestView("lot")} disabled={selectedId == null}><Icon name="focus" /><span className="lbl">Lot</span></button>
      <button className="quiet" title="Stand on the street" aria-label="Street view" onClick={() => requestView("street")}><Icon name="road" /><span className="lbl">Street</span></button>
      <button className="quiet" title="Fly over the city and back" aria-label="Fly over the city" onClick={() => useStore.getState().setTour(true)}><Icon name="tour" /><span className="lbl">Tour</span></button>
      <span className="divider" />
      <button className="quiet" aria-expanded={open} aria-haspopup="true" aria-label="Display options" onClick={() => setOpen(!open)}><Icon name="layers" /><span className="lbl">Display</span></button>
      {open && (
        <div className="overlay display-menu" role="group" aria-label="Display options">
          <span className="label">Show on map</span>
          {LAYER_LABELS.map(([k, label]) => (
            <label key={k}>
              <input type="checkbox" checked={layers[k]} onChange={() => toggleLayer(k)} />
              {label}
            </label>
          ))}
          <TimePanel hour={hour} />
          <div className="timepanel">
            <span className="label">Detail</span>
            <div className="seg" role="group" aria-label="Detail level">
              {TIERS.map(([t, label]) => <button key={t} aria-pressed={tier === t} onClick={() => chooseDetail(t)}>{label}</button>)}
            </div>
            <p className="muted timefacts">Chosen for this device and lowered by itself if the map runs slowly. Low is best for older phones.</p>
          </div>
          <p className="muted timefacts sources">The city, bay and hills around the lots are an illustration, not the real surroundings. Mountains: contains modified Copernicus Sentinel data 2023; Copernicus DEM © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA, all rights reserved.</p>
        </div>
      )}
    </div>
  );
}

/** Time of day: moves the sun across today's sky at the site. */
function TimePanel({ hour }: { hour: number }) {
  const setHour = useStore.getState().setHour;
  const { rise, set } = sunTimes();
  const sunAlt = (sunPosition(siteTime(hour)).alt * 180) / Math.PI;
  const sky = sunAlt > 12 ? "Daylight" : sunAlt > -0.8 ? "Golden hour" : sunAlt > -7 ? "Dusk" : "Night";
  const fmtHour = (h: number) => {
    const hh = Math.floor(h) % 24, mm = Math.round((h - Math.floor(h)) * 60);
    return new Date(2000, 0, 1, hh, mm).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });
  };
  return (
    <div className="timepanel">
      <span className="label">Time of day · {SITE.label}</span>
      <div className="range-field">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <output className="mono">{fmtHour(hour)}</output>
          <span className="muted" style={{ fontSize: 12 }}>{sky}</span>
        </div>
        <input id="time-of-day" type="range" min={5} max={21} step={0.25} value={hour} aria-label="Time of day" onChange={(e) => setHour(Number(e.target.value))} />
      </div>
      <p className="muted timefacts">Sunrise {fmtSiteTime(rise)} · sunset {fmtSiteTime(set)}</p>
    </div>
  );
}

/** Day, golden hour or night in one tap: the sun travels there and the lights come on after dark. */
export function SkyControl() {
  const hour = useStore((s) => s.hourGoal ?? s.hour);
  const goHour = useStore.getState().goHour;
  // the preset nearest the current hour is the pressed one
  const near = SKY_PRESETS.reduce((a, b) => (Math.abs(b.hour - hour) < Math.abs(a.hour - hour) ? b : a));
  return (
    <div className="overlay skyctl" role="group" aria-label="Light">
      {SKY_PRESETS.map((p) => (
        <button key={p.id} className="quiet" aria-pressed={near.id === p.id && Math.abs(p.hour - hour) < 1.25} title={p.label} aria-label={p.label} onClick={() => goHour(p.hour)}>
          <Icon name={p.icon} /><span className="lbl">{p.label}</span>
        </button>
      ))}
    </div>
  );
}

/** While the drone flies, a tap anywhere or Escape brings the visitor back to the lots. */
export function TourVeil() {
  const tour = useStore((s) => s.tour);
  const stop = useStore.getState().setTour;
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!tour) return;
    ref.current?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") stop(false); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [tour, stop]);
  if (!tour) return null;
  return (
    <div className="tourveil" onClick={() => stop(false)} onWheel={() => stop(false)}>
      <button ref={ref}><Icon name="x" />Stop the tour</button>
    </div>
  );
}
