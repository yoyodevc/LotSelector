import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, fetchProject, fetchProjects, type HouseModel, type Project, type ProjectSummary } from "./api";
import { useStore } from "./store";
import { Icon, Wordmark } from "./components/Icon";
import { SiteScene } from "./scene/SiteScene";
import { LotDrawer } from "./components/LotDrawer";
import { FindPanel } from "./components/FindPanel";
import { SkyControl, TourVeil, ViewControls } from "./components/ViewControls";
import { LotList } from "./components/LotList";
import { ModelPreviewModal } from "./components/ModelPreviewModal";
import { ErrorBoundary } from "./ErrorBoundary";

const HINT_KEY = "lotselector-hint-seen";

function hasWebGL() {
  try {
    // three.js r163+ only renders with WebGL 2; a WebGL 1-only browser would get an empty map
    return !!document.createElement("canvas").getContext("webgl2");
  } catch {
    return false;
  }
}

export function Viewer() {
  const [project, setProject] = useState<Project | null>(null);
  const [models, setModels] = useState<HouseModel[]>([]);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [error, setError] = useState("");
  const [params, setParams] = useSearchParams();
  const selId = useStore((s) => s.selectedId);
  const mode = useStore((s) => s.mode);
  const synced = useRef(false);
  const webglSupported = useMemo(hasWebGL, []);
  const [sceneFailed, setSceneFailed] = useState(false);
  const webgl = webglSupported && !sceneFailed;

  const projectParam = params.get("project");
  useEffect(() => {
    fetchProjects().then(setProjects).catch(() => {});
    api<HouseModel[]>("/api/house-models").then(setModels).catch(() => {});
  }, []);
  useEffect(() => {
    setProject(null);
    synced.current = false;
    fetchProject(projectParam ? Number(projectParam) : undefined)
      .then(setProject)
      .catch((e) => setError(e.message || "Could not reach the server."));
  }, [projectParam]);
  useEffect(() => {
    if (!webgl) useStore.getState().setMode("list");
  }, [webgl]);

  const lots = useMemo(() => project?.blocks.flatMap((b) => b.lots) ?? [], [project]);

  // URL -> store (initial load and back/forward)
  const urlLot = params.get("lot");
  useEffect(() => {
    if (!lots.length) return;
    synced.current = true;
    const id = urlLot ? Number(urlLot) : null;
    if (id !== useStore.getState().selectedId && (id === null || lots.some((l) => l.id === id))) {
      useStore.getState().select(id);
    }
  }, [urlLot, lots]);

  // store -> URL
  useEffect(() => {
    if (!project || !synced.current) return;
    const selectedId = useStore.getState().selectedId;
    const current = params.get("lot");
    if ((selectedId == null && current == null) || String(selectedId) === current) return;
    setParams((p) => {
      const n = new URLSearchParams(p);
      if (selectedId == null) n.delete("lot");
      else n.set("lot", String(selectedId));
      return n;
    });
  }, [selId, project]); // eslint-disable-line react-hooks/exhaustive-deps

  const selected = lots.find((l) => l.id === selId);

  useEffect(() => {
    if (!project) return;
    document.title = selected ? `Lot ${selected.lotNumber} · ${project.name}` : `${project.name} · Lot Selector`;
  }, [project, selected]);

  // loading screen: real progress from the house model downloads, then the first drawn frame
  const sceneReady = useStore((s) => s.sceneReady);
  const modelLoads = useStore((s) => s.modelLoads);
  const notice = useStore((s) => s.notice);
  const focusId = useStore((s) => s.focusId);
  const touring = useStore((s) => s.tour);
  const modalOpen = useStore((s) => s.modalModelId != null);
  const loads = Object.values(modelLoads);
  const bytes = loads.reduce((t, l) => t + (l.done ? 1 : l.total ? l.loaded / l.total : 0), 0);
  const progress = sceneReady ? 100 : Math.round(20 + (loads.length ? (bytes / loads.length) * 65 : 0) + (loads.length && loads.every((l) => l.done) ? 10 : 0));
  const loadingText = !loads.length ? "Laying out the site plan" : loads.every((l) => l.done) ? "Drawing the site" : `Loading house models, ${loads.filter((l) => l.done).length} of ${loads.length}`;

  // one-time hint, gone for good after the first touch of the map
  const [hint, setHint] = useState(() => { try { return !localStorage.getItem(HINT_KEY); } catch { return false; } });
  const dismissHint = () => {
    if (!hint) return;
    setHint(false);
    try { localStorage.setItem(HINT_KEY, "1"); } catch { /* private mode: the hint simply shows again next visit */ }
  };
  useEffect(() => { if (selId != null) dismissHint(); }, [selId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error)
    return (
      <div className="center-screen" style={{ padding: 24, textAlign: "center" }}>
        <h2>The site plan could not load</h2>
        <p className="muted">{error} Check your connection and try again.</p>
        <button onClick={() => location.reload()}>Try again</button>
      </div>
    );
  if (!project)
    return (
      <div className="center-screen">
        <Wordmark name="Lot Selector" />
        <div className="spinner" />
        <p className="muted">Loading the site plan…</p>
      </div>
    );

  const available = lots.filter((l) => l.status === "available").length;

  return (
    <div className={`app${touring ? " touring" : ""}`}>
      {webgl && (
        <div
          className="canvas-wrap"
          aria-hidden={mode === "list"}
          tabIndex={mode === "list" ? -1 : 0}
          role="application"
          aria-label="3D site plan. Arrow keys turn the view, Shift and arrow keys move it, plus and minus zoom, Tab moves between lots, Enter selects a lot."
          onPointerDown={dismissHint}
          onKeyDown={dismissHint}
        >
          <ErrorBoundary fallback={null} onError={() => setSceneFailed(true)}>
            <SiteScene project={project} models={models} onFail={() => setSceneFailed(true)} />
          </ErrorBoundary>
        </div>
      )}
      <header className="brandbar">
        <Link to="/" className="wordmark" aria-label={`${project.name} home`}><Wordmark name={project.name.replace(/ Subdivision$/, "")} /></Link>
        <span className="tag">Demo</span>
        <span className="sep" />
        <span className="stock num"><b>{available}</b> of {lots.length} lots available</span>
        {projects.length > 1 && (
          <select aria-label="Project" value={project.id} onChange={(e) => { useStore.getState().select(null); setParams({ project: e.target.value }); }}>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
        <span className="grow" />
        {webgl && (
          <div className="seg" role="group" aria-label="Show as">
            <button aria-pressed={mode === "map"} onClick={() => useStore.getState().setMode("map")}><Icon name="map" /><span className="hide-sm">Map</span></button>
            <button aria-pressed={mode === "list"} onClick={() => useStore.getState().setMode("list")}><Icon name="list" /><span className="hide-sm">List</span></button>
          </div>
        )}
        <Link to="/admin" className="hide-sm" style={{ fontSize: 13, fontWeight: 500 }}>Staff sign in</Link>
      </header>

      <FindPanel lots={lots} />
      {mode === "list" && <LotList blocks={project.blocks} />}
      {notice && <p className="overlay notice" role="status">{notice}</p>}
      {!webgl && (
        <p className="muted" style={{ position: "absolute", bottom: 12, left: 16, zIndex: 4 }}>
          {sceneFailed ? "The 3D map could not run on this device, so lots are shown as a list." : "The 3D map needs WebGL, which this browser has turned off or does not support, so lots are shown as a list. Try Chrome, or turn WebGL on in this browser's settings."}
        </p>
      )}
      <LotDrawer />
      {webgl && (
        <div className={`loading ${sceneReady ? "done" : ""}`} aria-hidden={sceneReady}>
          <Wordmark name={project.name} />
          <div className="bar-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><div className="bar-fill" style={{ width: `${progress}%` }} /></div>
          <p className="muted">{loadingText}</p>
        </div>
      )}
      {mode === "map" && webgl && (
        <>
          <ViewControls />
          <div className="overlay legend" role="group" aria-label="Lot status">
            {(["available", "reserved", "sold"] as const).map((st) => (
              <span key={st}><span className={`swatch ${st}`} aria-hidden="true" />{st}</span>
            ))}
          </div>
          <button className="overlay compass" title="North. Click for the plan view with north up." aria-label="Plan view, north up" onClick={() => useStore.getState().requestView("top")}>
            <svg viewBox="0 0 28 28" aria-hidden="true"><path d="M14 3 L18 15 L14 13 L10 15 Z" fill="var(--accent)" /><path d="M14 25 L10 15 L14 13 L18 15 Z" fill="var(--line-strong)" /></svg>
          </button>
          <SkyControl />
          <TourVeil />
          {hint && sceneReady && selId == null && !modalOpen && <p className="overlay hint" role="status">{matchMedia("(pointer: coarse)").matches ? "Tap" : "Click"} a lot to see details</p>}
        </>
      )}
      <div className="sr-only" aria-live="polite" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>
        {(() => {
          const f = focusId != null && focusId !== selId ? lots.find((l) => l.id === focusId) : null;
          if (f) return `Lot ${f.lotNumber}, ${f.status}, ${f.areaSqm} square meters. Press Enter to select.`;
          return selected ? `Lot ${selected.lotNumber} selected, ${selected.status}` : "";
        })()}
      </div>
      <ModelPreviewModal webgl={webgl} />
    </div>
  );
}
