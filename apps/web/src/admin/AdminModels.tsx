import { useEffect, useMemo, useRef, useState } from "react";
import { confirmDialog, toast } from "../components/Dialogs";
import { Icon } from "../components/Icon";
import { api, fetchProject, fetchProjects, type HouseModel } from "../api";
import { Drawer, EmptyState, ErrorState, Menu, PageHead, Skeleton, fmtNum, useLoad } from "./ui";

const MAX_MB = 50; // the API rejects bigger uploads
const IMG_EXT = [".png", ".jpg", ".jpeg", ".webp", ".svg"];
const fmtSize = (b: number) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

export function AdminModels({ isAdmin }: { isAdmin: boolean }) {
  const { data: models, error, reload } = useLoad<HouseModel[]>(() => api("/api/house-models"), []);
  // count lots per model across every project, so staff can see what a delete would touch
  const { data: usage } = useLoad<Map<number, number>>(async () => {
    const list = await fetchProjects();
    const all = await Promise.all(list.map((p) => fetchProject(p.id)));
    const m = new Map<number, number>();
    for (const p of all) for (const b of p.blocks) for (const l of b.lots) for (const id of l.modelIds ?? []) m.set(id, (m.get(id) ?? 0) + 1);
    return m;
  }, [models]);
  const [editing, setEditing] = useState<HouseModel | "new" | null>(null);

  const remove = async (m: HouseModel) => {
    const n = usage?.get(m.id) ?? 0;
    if (!(await confirmDialog({ title: `Delete ${m.name}?`, message: `${n ? `It is linked to ${n} ${n === 1 ? "lot" : "lots"} and will be removed from them. ` : ""}This cannot be undone.`, confirmLabel: "Delete model", danger: true }))) return;
    try { await api(`/api/house-models/${m.id}`, { method: "DELETE" }); toast(`${m.name} deleted`); reload(); } catch (e: any) { toast(e.message, "error"); }
  };

  const head = <PageHead title="House models" sub="House designs buyers can preview on a lot."
    actions={<button className="btn primary" onClick={() => setEditing("new")}><Icon name="plus" />New model</button>} />;
  if (error && !models) return <>{head}<ErrorState message={error} onRetry={reload} /></>;

  return (
    <>
      {head}
      {!models ? (
        <div className="model-grid">{Array.from({ length: 3 }, (_, i) => <div key={i} className="box model"><Skeleton h={180} r={0} /><div className="model-body"><Skeleton h={20} w="60%" /><Skeleton h={14} /></div></div>)}</div>
      ) : !models.length ? (
        <EmptyState icon="home" title="No house models yet" text="Add a design with a picture and a 3D file so buyers can see it on a lot." action={<button className="btn primary" onClick={() => setEditing("new")}><Icon name="plus" />Add the first model</button>} />
      ) : (
        <div className="model-grid">
          {models.map((x) => {
            const used = usage ? usage.get(x.id) ?? 0 : null;
            return (
              <article key={x.id} className="box model">
                <button className="model-thumb" onClick={() => setEditing(x)} aria-label={`Edit ${x.name}`}>
                  {x.thumbnailUrl ? <img src={x.thumbnailUrl} alt="" loading="lazy" /> : <span className="no-thumb"><Icon name="image" size={28} />No picture yet</span>}
                  <span className={`badge3d${x.glbUrl ? " ok" : ""}`}><Icon name="cube" />{x.glbUrl ? "3D ready" : "No 3D file"}</span>
                </button>
                <div className="model-body">
                  <div className="model-title">
                    <h2>{x.name}</h2>
                    <Menu label={`Actions for ${x.name}`} button={<Icon name="more" />} items={[
                      { label: "Edit model", icon: <Icon name="edit" />, onSelect: () => setEditing(x) },
                      ...(isAdmin ? ["sep" as const, { label: "Delete model", icon: <Icon name="trash" />, danger: true, onSelect: () => remove(x) }] : []),
                    ]} />
                  </div>
                  <p className="model-desc">{x.description || <span className="muted">No description yet.</span>}</p>
                  <div className="specs">
                    <span className="spec"><Icon name="ruler" /><b className="num">{fmtNum(x.floorAreaSqm)}</b> sqm</span>
                    <span className="spec"><Icon name="bed" /><b className="num">{x.bedrooms}</b> bed</span>
                    <span className="spec"><Icon name="bath" /><b className="num">{x.bathrooms}</b> bath</span>
                  </div>
                  <p className="model-used">{used == null ? <Skeleton h={14} w={90} /> : used ? <>Offered on <b className="num">{used}</b> {used === 1 ? "lot" : "lots"}</> : "Not linked to any lot yet"}</p>
                </div>
              </article>
            );
          })}
        </div>
      )}
      {editing && <ModelEditor model={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </>
  );
}

function ModelEditor({ model, onClose, onSaved }: { model: HouseModel | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: model?.name ?? "", description: model?.description ?? "", floorAreaSqm: model ? String(model.floorAreaSqm) : "", bedrooms: model ? String(model.bedrooms) : "", bathrooms: model ? String(model.bathrooms) : "" });
  const [thumb, setThumb] = useState<File | null>(null);
  const [glb, setGlb] = useState<File | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const dirty = !!thumb || !!glb || f.name !== (model?.name ?? "") || f.description !== (model?.description ?? "") || (model ? f.floorAreaSqm !== String(model.floorAreaSqm) || f.bedrooms !== String(model.bedrooms) || f.bathrooms !== String(model.bathrooms) : !!(f.floorAreaSqm || f.bedrooms || f.bathrooms));
  const nameErr = tried && !f.name.trim() ? "Give the model a name." : "";

  const close = async () => {
    if (dirty && !(await confirmDialog({ title: "Discard your changes?", message: "This house model has edits that are not saved yet.", confirmLabel: "Discard changes", danger: true }))) return;
    onClose();
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!f.name.trim()) return;
    const fd = new FormData();
    Object.entries(f).forEach(([k, v]) => fd.append(k, v));
    if (thumb) fd.append("thumbnail", thumb);
    if (glb) fd.append("glb", glb);
    setBusy(true);
    try {
      await api(model ? `/api/house-models/${model.id}` : "/api/house-models", { method: model ? "PUT" : "POST", body: fd });
      toast(model ? `${f.name} saved` : `${f.name} added`);
      onSaved();
    } catch (err: any) { toast(err.message, "error"); setBusy(false); }
  };

  return (
    <Drawer title={model ? `Edit ${model.name}` : "New house model"} sub="Buyers see the picture, specs and 3D model on lots it is linked to." onClose={close} labelId="model-title"
      footer={<><span className="grow" /><button type="button" className="btn hide-phone" onClick={close}>Cancel</button><button form="model-form" className="btn primary" disabled={busy}>{busy ? <><span className="spin" />Saving</> : model ? "Save model" : "Add model"}</button></>}>
      <form id="model-form" className="form" noValidate onSubmit={save}>
        <section className="fsec">
          <div className="field">
            <label htmlFor="m-name">Name</label>
            <input id="m-name" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} data-autofocus aria-invalid={!!nameErr} placeholder="Family Two Storey" />
            {nameErr && <span className="ferr">{nameErr}</span>}
          </div>
          <div className="field">
            <label htmlFor="m-desc">Description</label>
            <textarea id="m-desc" className="input" rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="One or two sentences buyers will read." />
          </div>
          <div className="fgrid three">
            <div className="field"><label htmlFor="m-area">Floor area, sqm</label><input id="m-area" className="input num" type="number" inputMode="decimal" min="0" step="any" value={f.floorAreaSqm} onChange={(e) => setF({ ...f, floorAreaSqm: e.target.value })} /></div>
            <div className="field"><label htmlFor="m-bed">Bedrooms</label><input id="m-bed" className="input num" type="number" inputMode="numeric" min="0" value={f.bedrooms} onChange={(e) => setF({ ...f, bedrooms: e.target.value })} /></div>
            <div className="field"><label htmlFor="m-bath">Bathrooms</label><input id="m-bath" className="input num" type="number" inputMode="numeric" min="0" value={f.bathrooms} onChange={(e) => setF({ ...f, bathrooms: e.target.value })} /></div>
          </div>
        </section>
        <section className="fsec">
          <h3 className="fsec-title">Picture</h3>
          <DropZone id="m-thumb" accept={IMG_EXT} file={thumb} onFile={setThumb} current={model?.thumbnailUrl ?? null} image
            label="Drop a picture here, or click to choose" help="PNG, JPG, WebP or SVG, up to 50 MB. A wide picture looks best." />
        </section>
        <section className="fsec">
          <h3 className="fsec-title">3D model</h3>
          <DropZone id="m-glb" accept={[".glb"]} file={glb} onFile={setGlb} current={model?.glbUrl ?? null}
            label="Drop a .glb file here, or click to choose" help="One .glb file, up to 50 MB. Buyers can turn it around on the lot." />
        </section>
      </form>
    </Drawer>
  );
}

function DropZone({ id, accept, file, onFile, current, image, label, help }: {
  id: string; accept: string[]; file: File | null; onFile: (f: File | null) => void; current: string | null; image?: boolean; label: string; help: string;
}) {
  const [over, setOver] = useState(false);
  const [err, setErr] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const preview = useMemo(() => (file && image ? URL.createObjectURL(file) : null), [file, image]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const take = (f?: File | null) => {
    setErr("");
    if (!f) return;
    const ext = f.name.slice(f.name.lastIndexOf(".")).toLowerCase();
    if (!accept.includes(ext)) return setErr(`${f.name} is not a ${accept.join(", ")} file.`);
    if (f.size > MAX_MB * 1e6) return setErr(`${f.name} is ${fmtSize(f.size)}. The limit is ${MAX_MB} MB.`);
    onFile(f);
  };
  const src = preview ?? (image ? current : null);

  return (
    <div className="dz-wrap">
      <label htmlFor={id} className={`dz${over ? " over" : ""}${err ? " bad" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files[0]); }}>
        {src ? <img className="dz-img" src={src} alt="" /> : <span className="dz-ico"><Icon name={image ? "image" : "cube"} size={22} /></span>}
        <span className="dz-text">
          <b>{file ? file.name : current ? (image ? "Current picture" : current.split("/").pop()) : label}</b>
          <small>{file ? `${fmtSize(file.size)} · will upload when you save` : current ? "Drop or click to replace it" : help}</small>
        </span>
        <input ref={input} id={id} type="file" accept={accept.join(",")} className="sr-only" onChange={(e) => take(e.target.files?.[0])} />
      </label>
      {file && <button type="button" className="linkbtn" onClick={() => { onFile(null); if (input.current) input.current.value = ""; }}>Remove {file.name}</button>}
      {err && <span className="ferr" role="alert">{err}</span>}
    </div>
  );
}
