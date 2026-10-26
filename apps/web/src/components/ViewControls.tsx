import { useEffect, useRef, useState } from "react";
import { useStore, type Layers } from "../store";
import { Icon } from "./Icon";
import { SITE, fmtSiteTime, moonPosition, siteHour, sunPosition, sunTimes } from "../scene/celestial";
import { useSceneTime } from "../scene/SkySystem";

const LAYER_LABELS: [keyof Layers, string][] = [
  ["labels", "Lot numbers and street names"],
  ["context", "Neighbouring buildings"],
  ["trees", "Trees"],
  ["grass", "Grass detail"],
];

export function ViewControls() {
  const selectedId = useStore((s) => s.selectedId);
  const layers = useStore((s) => s.layers);
  const time = useStore((s) => s.time);
  const date = useSceneTime();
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
      <button className="quiet" onClick={() => requestView("overview")}><Icon name="overview" />Overview</button>
      <button className="quiet" onClick={() => requestView("top")}><Icon name="plan" />Plan</button>
      <button className="quiet" onClick={() => requestView("lot")} disabled={selectedId == null}><Icon name="focus" />Lot</button>
      <span className="divider" />
      <button className="quiet" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(!open)}><Icon name="layers" />Display</button>
      {open && (
        <div className="overlay display-menu" role="group" aria-label="Map layers">
          <span className="label">Show on map</span>
          {LAYER_LABELS.map(([k, label]) => (
            <label key={k}>
              <input type="checkbox" checked={layers[k]} onChange={() => toggleLayer(k)} />
              {label}
            </label>
          ))}
          <TimePanel live={time.live} hour={time.live ? siteHour(date) : time.hour} date={date} />
        </div>
      )}
    </div>
  );
}

/** Time of day: follow the real clock at the site, or scrub through today. Sun and moon come from real ephemerides. */
function TimePanel({ live, hour, date }: { live: boolean; hour: number; date: Date }) {
  const setTime = useStore.getState().setTime;
  const { rise, set } = sunTimes(date);
  const sunAlt = (sunPosition(date).alt * 180) / Math.PI;
  const moon = moonPosition(date);
  const sky = sunAlt > 6 ? "Daylight" : sunAlt > -0.8 ? "Golden hour" : sunAlt > -6 ? "Twilight" : "Night";
  const fmtHour = (h: number) => {
    const hh = Math.floor(h) % 24, mm = Math.round((h - Math.floor(h)) * 60);
    return new Date(2000, 0, 1, hh, mm).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });
  };
  return (
    <div className="timepanel">
      <span className="label">Time of day · {SITE.label}</span>
      <label>
        <input type="checkbox" checked={live} onChange={(e) => setTime({ live: e.target.checked, hour: Math.round(hour * 4) / 4 })} />
        Live, now
      </label>
      <div className="range-field">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <output className="mono">{fmtHour(hour)}</output>
          <span className="muted" style={{ fontSize: 12 }}>{sky}</span>
        </div>
        <input id="time-of-day" type="range" min={0} max={23.75} step={0.25} value={hour} aria-label="Time of day"
          onChange={(e) => setTime({ live: false, hour: Number(e.target.value) })} />
      </div>
      <p className="muted timefacts">Sunrise {fmtSiteTime(rise)} · sunset {fmtSiteTime(set)}<br />Moon {Math.round(moon.illum * 100)}% lit, {moon.alt > 0 ? "up" : "below the horizon"}</p>
    </div>
  );
}
