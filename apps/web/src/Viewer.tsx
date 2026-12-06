import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, fetchProject, fetchProjects, type HouseModel, type Project, type ProjectSummary } from "./api";
import { useStore } from "./store";
import { Icon, Wordmark } from "./components/Icon";
import { SiteScene } from "./scene/SiteScene";
import { LotDrawer } from "./components/LotDrawer";
import { FindPanel } from "./components/FindPanel";
import { ViewControls } from "./components/ViewControls";
import { LotList } from "./components/LotList";
import { ModelPreviewModal } from "./components/ModelPreviewModal";
import { useProgress } from "@react-three/drei";
import { ErrorBoundary } from "./ErrorBoundary";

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

  // Some browsers do not report the new canvas size after first layout or when the device is rotated.
  // A stale size makes the 3D hit-test land in the wrong place, so lots stop responding to taps.
  // Nudge a resize now and after every orientation or viewport change.
  useEffect(() => {
    if (!project) return;
    const nudge = () => {
      for (const ms of [0, 150, 500]) setTimeout(() => window.dispatchEvent(new Event("resize")), ms);
    };
    nudge();
    // re-announce every real window resize a moment later, once the browser has finished laying out
    let own = false;
    const echo = () => {
      if (own) return;
      setTimeout(() => {
        own = true;
        window.dispatchEvent(new Event("resize"));
        own = false;
      }, 120);
    };
    window.addEventListener("resize", echo);
    window.addEventListener("orientationchange", nudge);
    window.visualViewport?.addEventListener("resize", nudge);
    const wrap = document.querySelector(".canvas-wrap");
    const ro = wrap ? new ResizeObserver(() => window.dispatchEvent(new Event("resize"))) : null;
    if (wrap) ro!.observe(wrap);
    return () => {
      window.removeEventListener("resize", echo);
      window.removeEventListener("orientationchange", nudge);
      window.visualViewport?.removeEventListener("resize", nudge);
      ro?.disconnect();
    };
  }, [project]);

  const selected = lots.find((l) => l.id === selId);

  useEffect(() => {
    if (!project) return;
    document.title = selected ? `Lot ${selected.lotNumber} · ${project.name}` : `${project.name} · Lot Selector`;
  }, [project, selected]);

  const { active: loadingAssets, progress } = useProgress();
  const [sceneReady, setSceneReady] = useState(false);
  useEffect(() => {
    if (!project || loadingAssets) return;
    const t = setTimeout(() => setSceneReady(true), 400);
    return () => clearTimeout(t);
  }, [project, loadingAssets]);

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
    <div className="app">
      {webgl && (
        <div className="canvas-wrap" aria-hidden={mode === "list"}>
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
      {!webgl && (
        <p className="muted" style={{ position: "absolute", bottom: 12, left: 16 }}>
          {sceneFailed ? "The 3D map could not run on this device, so lots are shown as a list." : "The 3D map needs WebGL, which this browser has turned off or does not support, so lots are shown as a list. Try Chrome, or turn WebGL on in this browser's settings."}
        </p>
      )}
      <LotDrawer />
      {webgl && (
        <div className={`loading ${sceneReady ? "done" : ""}`} aria-hidden={sceneReady}>
          <Wordmark name={project.name} />
          <div className="bar-track"><div className="bar-fill" style={{ width: `${Math.max(8, loadingAssets ? progress : 100)}%` }} /></div>
          <p className="muted">Building the 3D site, terrain and houses</p>
        </div>
      )}
      {mode === "map" && webgl && (
        <>
          <ViewControls />
          {selId == null && <div className="overlay compass" title="North is up in Plan view" aria-hidden="true">
            <svg viewBox="0 0 28 28"><path d="M14 3 L18 15 L14 13 L10 15 Z" fill="var(--ink)" /><path d="M14 25 L10 15 L14 13 L18 15 Z" fill="var(--line-strong)" /></svg>
          </div>}
        </>
      )}
      <div className="sr-only" aria-live="polite" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>
        {selected ? `Lot ${selected.lotNumber} selected, ${selected.status}` : ""}
      </div>
      <ModelPreviewModal />
    </div>
  );
}
