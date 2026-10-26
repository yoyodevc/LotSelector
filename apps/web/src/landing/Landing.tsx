import { useEffect, useMemo, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { fetchProject, fetchProjects, formatPrice, type Lot, type Project } from "../api";
import { Icon, Wordmark } from "../components/Icon";
import "../admin/admin.css";
import "./landing.css";

// Front page for buyers: one message, one button, and the live plan of the first project.
// Wide screens get the plan tilted like a model with a lot card beside the copy; phones and
// tablets get a centered layout with a flat plan and a tooltip. Clicking a lot opens it on /map.

const STEPS: { icon: string; title: string; text: string }[] = [
  { icon: "map", title: "Pick a lot", text: "Browse the map and compare price and size." },
  { icon: "mail", title: "Send a request", text: "Leave your name and number. No account needed." },
  { icon: "check", title: "Get confirmed", text: "Our sales team gets back to you." },
];

const STATUSES = ["available", "reserved", "sold"] as const;
const STATUS_LABEL: Record<string, string> = { available: "Available", reserved: "Reserved", sold: "Sold" };
const WIDE = "(min-width: 1000px)";

function useWide() {
  const [wide, setWide] = useState(() => window.matchMedia(WIDE).matches);
  useEffect(() => {
    const mq = window.matchMedia(WIDE);
    const onChange = () => setWide(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return wide;
}

export function Landing() {
  const { search } = useLocation();
  const wide = useWide();
  const [project, setProject] = useState<Project | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    document.title = "Lot Selector · Find and reserve a lot";
    fetchProjects()
      .then((list) => (list.length ? fetchProject(list[0].id) : null))
      .then(setProject)
      .catch(() => setFailed(true));
  }, []);

  // old shared links pointed at /?lot=12; the site map now lives at /map
  const params = new URLSearchParams(search);
  if (params.has("lot") || params.has("project")) return <Navigate to={`/map${search}`} replace />;

  const lots = project?.blocks.flatMap((b) => b.lots) ?? [];
  const count = (s: string) => (project ? lots.filter((l) => l.status === s).length : "–");
  const go = <Link to="/map" className="btn primary lg lp-go">Open the site map<Icon name="chevron" /></Link>;

  return (
    <div className={`ax lp ${wide ? "lp-wide" : "lp-narrow"}`}>
      <a className="skip" href="#lp-main">Skip to content</a>
      <header className="lp-top lp-wrap">
        <Link to="/" className="lp-brand" aria-label="Lot Selector home"><Wordmark name="Lot Selector" /></Link>
        <Link to="/admin" className="lp-staff">Staff sign in</Link>
      </header>

      <main id="lp-main">
        {wide ? (
          <section className="lp-wrap lp-hero-b">
            <div className="lp-copy">
              {project && <p className="lp-eyebrow">{project.name}</p>}
              <h1>Find and reserve your lot online</h1>
              <p className="lp-lead">See every lot that is still for sale, compare price and size, and send a request in a minute.</p>
              {go}
              <dl className="lp-stats">
                {STATUSES.map((s) => (
                  <div key={s}>
                    <dd className="num">{count(s)}</dd>
                    <dt><span className={`st-dot st-${s}`} aria-hidden="true" />{STATUS_LABEL[s]}</dt>
                  </div>
                ))}
              </dl>
            </div>
            <Plan project={project} failed={failed} tilted />
          </section>
        ) : (
          <>
            <section className="lp-wrap lp-hero-a">
              <p className="lp-pill">
                <span className="lp-pulse" aria-hidden="true" />
                {project ? `${count("available")} lots available now` : failed ? "Lots for sale" : "Checking available lots"}
              </p>
              <h1>Find your lot{project && <> at <span className="lp-name">{project.name}</span></>}</h1>
              <p className="lp-lead">See every lot that is still for sale, compare price and size, and reserve the one you like online.</p>
              {go}
            </section>
            <section className="lp-wrap lp-stage" aria-label="Live site plan">
              <div className="box lp-window">
                <div className="lp-window-bar">
                  <b>{project?.name ?? "Site plan"}</b>
                  <ul className="lp-legend" aria-label="Lot counts">
                    {STATUSES.map((s) => (
                      <li key={s}><span className={`st-dot st-${s}`} aria-hidden="true" />{STATUS_LABEL[s]}<b className="num">{count(s)}</b></li>
                    ))}
                  </ul>
                </div>
                <Plan project={project} failed={failed} />
              </div>
              <p className="lp-hint"><span className="lp-hint-mouse">Hover a lot to see its price. Click it to view it in 3D.</span><span className="lp-hint-touch">Tap a lot to see its price.</span></p>
            </section>
          </>
        )}

        <section className="lp-how" aria-label="How it works">
          <ol className="lp-steps lp-wrap">
            {STEPS.map((s, i) => (
              <li key={s.title}>
                <span className="lp-step-ico"><Icon name={s.icon} /></span>
                <div>
                  <h2><span className="num">{i + 1}.</span> {s.title}</h2>
                  <p>{s.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      </main>

      <footer className="lp-foot lp-wrap">© Lot Selector</footer>
    </div>
  );
}

/** The first project's lots, roads and parks coloured by status, either flat or tilted like a model. */
function Plan({ project, failed, tilted = false }: { project: Project | null; failed: boolean; tilted?: boolean }) {
  const navigate = useNavigate();
  const shape = useMemo(() => {
    if (!project) return null;
    const lots = project.blocks.flatMap((b) => b.lots);
    const pts = [...lots.flatMap((l) => l.polygon), ...(project.roads ?? []).flatMap((r) => r.points)];
    if (!pts.length) return null;
    const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
    const pad = 10, x0 = Math.min(...xs) - pad, z0 = Math.min(...zs) - pad;
    return { lots, x0, z0, w: Math.max(...xs) - x0 + pad, h: Math.max(...zs) - z0 + pad };
  }, [project]);
  const [hoverId, setHoverId] = useState<number | null>(null);
  const [touch, setTouch] = useState(false);

  if (!shape) {
    return (
      <div className={tilted ? "lp-scene lp-empty" : "lp-plan lp-empty"}>
        {project ? "No lots drawn yet" : failed ? "Could not load the plan. Open the site map to try again." : <span className="skel" />}
      </div>
    );
  }
  const active = shape.lots.find((l) => l.id === hoverId) ?? shape.lots.find((l) => l.status === "available") ?? null;
  const pts = (poly: number[][], dz = 0) => poly.map((p) => `${p[0]},${p[1] + dz}`).join(" ");
  const open = (id: number) => navigate(`/map?lot=${id}`);
  // on the flat phone plan a tap picks the lot for the card below; a mouse click opens it
  const pick = (id: number) => (!tilted && touch ? setHoverId(id) : open(id));

  const svg = (
    <svg viewBox={`${shape.x0} ${shape.z0} ${shape.w} ${shape.h + (tilted ? 3 : 0)}`} preserveAspectRatio="xMidYMid meet" onMouseLeave={() => !touch && setHoverId(null)}>
      {tilted && <rect className="lp-ground" x={shape.x0} y={shape.z0} width={shape.w} height={shape.h} rx="4" />}
      {project!.amenities?.map((a) => <polygon key={`a${a.id}`} className="lp-park" points={pts(a.polygon)} />)}
      {project!.roads?.map((r) => <polyline key={`r${r.id}`} className="lp-road" points={pts(r.points)} strokeWidth={r.widthM} />)}
      {tilted && shape.lots.map((l) => <polygon key={`s${l.id}`} className={`lp-side ${l.status}`} points={pts(l.polygon, 1.6)} />)}
      {shape.lots.map((l) => (
        <polygon
          key={l.id}
          className={`lp-lot ${l.status}${active?.id === l.id ? " on" : ""}`}
          points={pts(l.polygon)}
          tabIndex={0}
          role="link"
          aria-label={`Lot ${l.lotNumber}, ${STATUS_LABEL[l.status]}, ${l.areaSqm} square meters, ${formatPrice(l.price)}`}
          onMouseEnter={() => setHoverId(l.id)}
          onFocus={() => setHoverId(l.id)}
          onPointerDown={(e) => setTouch(e.pointerType !== "mouse")}
          onClick={() => pick(l.id)}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(l.id); } }}
        />
      ))}
    </svg>
  );

  if (tilted) {
    return (
      <div className="lp-scene">
        <div className="lp-tilt" style={{ aspectRatio: `${shape.w} / ${shape.h}` }}>{svg}</div>
        {active && <LotCard lot={active} />}
      </div>
    );
  }

  return (
    <>
      <div className="lp-plan">
        <div className="lp-plan-in" style={{ aspectRatio: `${shape.w} / ${shape.h}` }}>{svg}</div>
      </div>
      {active && (
        <div className="lp-pick" aria-live="polite">
          <span className="lp-pick-txt">
            <span className="lp-pick-head"><b>Lot {active.lotNumber}</b><span className={`lp-st ${active.status}`}>{STATUS_LABEL[active.status]}</span></span>
            <span className="lp-pick-meta">{active.areaSqm} sqm · {formatPrice(active.price)}</span>
          </span>
          <Link to={`/map?lot=${active.id}`} className="lp-pick-go">View in 3D<Icon name="chevron" /></Link>
        </div>
      )}
    </>
  );
}

function LotCard({ lot }: { lot: Lot }) {
  return (
    <Link to={`/map?lot=${lot.id}`} className="lp-card">
      <span className={`lp-st ${lot.status}`}>{STATUS_LABEL[lot.status]}</span>
      <b>Lot {lot.lotNumber}</b>
      <span className="lp-card-meta">{lot.areaSqm} sqm</span>
      <span className="lp-card-price num">{formatPrice(lot.price)}</span>
      <span className="lp-card-go">View in 3D<Icon name="chevron" /></span>
    </Link>
  );
}
