import { useEffect, useRef, useState } from "react";
import { api, type HouseModel } from "../api";
import { useStore } from "../store";

/**
 * Model viewer. It has no canvas of its own: the map's canvas is raised above this dialog and clipped to the
 * window below, and the scene swaps the site for the model on a turntable. One WebGL context, not two.
 */
export function ModelPreviewModal({ webgl }: { webgl: boolean }) {
  const id = useStore((s) => s.modalModelId);
  const [model, setModel] = useState<HouseModel | null>(null);
  const load = useStore((s) => (model?.glbUrl ? s.modelLoads[model.glbUrl] : undefined));
  const win = useRef<HTMLDivElement>(null);
  const shown = !!(id != null && webgl && model?.glbUrl && load?.done);

  useEffect(() => {
    setModel(null);
    if (id == null) return;
    api<HouseModel>(`/api/house-models/${id}`).then(setModel).catch(() => {});
  }, [id]);

  // Escape closes the viewer only: it is caught first, so the lot behind stays selected
  useEffect(() => {
    if (id == null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      useStore.getState().setModalModel(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [id]);

  // tell the stylesheet where the window is, so the canvas can be clipped to it
  useEffect(() => {
    const root = document.documentElement, el = win.current;
    if (!shown || !el) return;
    const place = () => {
      const r = el.getBoundingClientRect();
      root.style.setProperty("--mv-t", `${r.top}px`);
      root.style.setProperty("--mv-l", `${r.left}px`);
      root.style.setProperty("--mv-r", `${Math.max(0, window.innerWidth - r.right)}px`);
      root.style.setProperty("--mv-b", `${Math.max(0, window.innerHeight - r.bottom)}px`);
    };
    place();
    root.classList.add("showroom");
    const ro = new ResizeObserver(place);
    ro.observe(el);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      root.classList.remove("showroom");
      ro.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [shown]);

  if (id == null) return null;
  const close = () => useStore.getState().setModalModel(null);
  const pct = load && load.total ? Math.round((load.loaded / load.total) * 100) : null;

  return (
    <div className="modal-backdrop" onClick={close}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={model ? `${model.name} in 3D` : "House model"} onClick={(e) => e.stopPropagation()}>
        <button className="close" aria-label="Close" onClick={close}>×</button>
        <h3>{model?.name ?? "Loading…"}</h3>
        {model && <p className="muted">{model.floorAreaSqm} sqm · {model.bedrooms} bd · {model.bathrooms} ba</p>}
        <div className="modal-canvas" ref={win}>
          {!shown && (
            <p className="muted center">
              {!model ? "Loading…" : !model.glbUrl ? "No 3D file uploaded for this model." : !webgl ? "3D is not supported on this device." : `Loading the model${pct != null ? ` ${pct}%` : "…"}`}
            </p>
          )}
        </div>
        {shown && load?.error && <p className="muted" style={{ marginTop: 8 }}>The 3D file could not be shown ({load.error}), so a plain block stands in for it.</p>}
        {shown && <p className="muted" style={{ marginTop: 8 }}>Drag to turn, pinch or scroll to zoom.</p>}
      </div>
    </div>
  );
}
