import { useEffect, useMemo, useRef, useState } from "react";
import { confirmDialog, toast } from "../components/Dialogs";
import { Icon } from "../components/Icon";
import { api, fetchProject, formatPrice, type HouseModel, type Lot, type Project, type Status } from "../api";
import { LotEditor, lotToForm, type LotForm } from "./LotEditor";
import { PlanLegend, SitePlan } from "./SitePlan";
import { EmptyState, ErrorState, Menu, PageHead, Skeleton, SkeletonRows, STATUSES, StatusBadge, StatusMenu, fmtNum, statusLabel, useLoad, useMedia } from "./ui";

type Row = Lot & { blockName: string };
type SortKey = "lot" | "area" | "price" | "status";
const natural = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const readView = () => { try { return localStorage.getItem("adm.lotsView") === "plan" ? "plan" : "table"; } catch { return "table"; } };

export function AdminLots({ projectId, isAdmin, openId, setOpenId, onMissing }: {
  projectId: number; isAdmin: boolean; openId: number | null; setOpenId: (id: number | null) => void; onMissing: (id: number) => void;
}) {
  const { data: project, error, reload, setData } = useLoad<Project>(() => fetchProject(projectId), [projectId]);
  const { data: models } = useLoad<HouseModel[]>(() => api("/api/house-models"), []);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<"all" | Status>("all");
  const [block, setBlock] = useState<number | "all">("all");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "lot", dir: 1 });
  const [view, setViewState] = useState<"table" | "plan">(readView);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [creating, setCreating] = useState<LotForm | null>(null);
  const phone = useMedia("(max-width: 767px)");
  const setView = (v: "table" | "plan") => { setViewState(v); try { localStorage.setItem("adm.lotsView", v); } catch { /* ignore */ } };

  const rows: Row[] = useMemo(() => project ? project.blocks.flatMap((b) => b.lots.map((l) => ({ ...l, blockName: b.name }))) : [], [project]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    const list = rows.filter((l) => (status === "all" || l.status === status) && (block === "all" || l.blockId === block) && (!t || `${l.blockName} ${l.lotNumber}`.toLowerCase().includes(t)));
    const by: Record<SortKey, (a: Row, b: Row) => number> = {
      lot: (a, b) => natural.compare(a.blockName, b.blockName) || natural.compare(a.lotNumber, b.lotNumber),
      area: (a, b) => a.areaSqm - b.areaSqm,
      price: (a, b) => a.price - b.price,
      status: (a, b) => STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status),
    };
    return list.sort((a, b) => by[sort.key](a, b) * sort.dir || by.lot(a, b));
  }, [rows, q, status, block, sort]);
  const counts = useMemo(() => Object.fromEntries(STATUSES.map((s) => [s, rows.filter((r) => r.status === s && (block === "all" || r.blockId === block)).length])), [rows, block]);
  const modelName = useMemo(() => new Map((models ?? []).map((m) => [m.id, m])), [models]);

  // the lot named in the URL may live in another project
  const editing = openId != null ? rows.find((r) => r.id === openId) ?? null : null;
  useEffect(() => { if (project && openId != null && !editing) onMissing(openId); }, [project, openId, editing, onMissing]);

  const patchLocal = (changes: Map<number, Partial<Lot>>) => setData((p) => p && { ...p, blocks: p.blocks.map((b) => ({ ...b, lots: b.lots.map((l) => (changes.has(l.id) ? { ...l, ...changes.get(l.id) } : l)) })) });

  /** Changes status right away, then saves; the toast offers Undo. */
  const changeStatus = async (ids: number[], to: Status, quiet = false) => {
    const before = new Map(ids.map((id) => [id, rows.find((r) => r.id === id)!.status]));
    const targets = ids.filter((id) => before.get(id) !== to);
    if (!targets.length) return;
    patchLocal(new Map(targets.map((id) => [id, { status: to }])));
    try {
      await Promise.all(targets.map((id) => api(`/api/lots/${id}/status`, { method: "PATCH", json: { status: to } })));
      if (!quiet) {
        const label = targets.length === 1 ? `Lot ${rows.find((r) => r.id === targets[0])!.lotNumber} is now ${to}` : `${targets.length} lots marked ${to}`;
        toast(label, "ok", {
          label: "Undo",
          run: async () => {
            const groups = new Map<Status, number[]>();
            targets.forEach((id) => groups.set(before.get(id)!, [...(groups.get(before.get(id)!) ?? []), id]));
            for (const [s, list] of groups) await changeStatusRaw(list, s);
            toast("Change undone");
          },
        });
      }
    } catch (e: any) {
      toast(e.message, "error");
    }
    reload();
  };
  const changeStatusRaw = async (ids: number[], to: Status) => {
    patchLocal(new Map(ids.map((id) => [id, { status: to }])));
    await Promise.all(ids.map((id) => api(`/api/lots/${id}/status`, { method: "PATCH", json: { status: to } })));
    reload();
  };

  const bodyOf = (l: Lot, extra: Partial<Lot> = {}) => ({ blockId: l.blockId, lotNumber: l.lotNumber, areaSqm: l.areaSqm, price: l.price, status: l.status, polygon: l.polygon, elevation: l.elevation, notes: l.notes, modelIds: l.modelIds ?? [], ...extra });
  const savePrice = async (l: Row, price: number) => {
    if (!(price > 0) || price === l.price) return;
    const old = l.price;
    patchLocal(new Map([[l.id, { price }]]));
    try {
      await api(`/api/lots/${l.id}`, { method: "PUT", json: bodyOf(l, { price }) });
      toast(`Lot ${l.lotNumber} price set to ${formatPrice(price)}`, "ok", { label: "Undo", run: async () => { await api(`/api/lots/${l.id}`, { method: "PUT", json: bodyOf(l, { price: old }) }); reload(); toast("Price restored"); } });
    } catch (e: any) { toast(e.message, "error"); }
    reload();
  };

  const remove = async (l: Row) => {
    if (!(await confirmDialog({ title: `Delete lot ${l.lotNumber}?`, message: "Its inquiries and house model links are deleted too. This cannot be undone.", confirmLabel: "Delete lot", danger: true }))) return false;
    try {
      await api(`/api/lots/${l.id}`, { method: "DELETE" });
      toast(`Lot ${l.lotNumber} deleted`);
      setSelected((s) => { const n = new Set(s); n.delete(l.id); return n; });
      reload();
      return true;
    } catch (e: any) { toast(e.message, "error"); return false; }
  };

  const save = async (body: object, andNext: boolean, id?: number) => {
    try {
      await api(id ? `/api/lots/${id}` : "/api/lots", { method: id ? "PUT" : "POST", json: body });
      toast(id ? `Lot ${(body as any).lotNumber} saved` : `Lot ${(body as any).lotNumber} added`);
      await reload();
      if (andNext && id) {
        const i = shown.findIndex((r) => r.id === id);
        setOpenId(shown[i + 1]?.id ?? null);
      } else { setOpenId(null); setCreating(null); }
      return true;
    } catch (e: any) { toast(e.message, "error"); return false; }
  };

  const toggle = (id: number) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const allShown = shown.length > 0 && shown.every((r) => selected.has(r.id));
  const sortBy = (key: SortKey) => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : 1 }));
  const ariaSort = (key: SortKey) => (sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none");
  const filtered = q.trim() !== "" || status !== "all" || block !== "all";
  const clearFilters = () => { setQ(""); setStatus("all"); setBlock("all"); };

  const newLot = () => setCreating({
    blockId: block !== "all" ? block : project?.blocks[0]?.id ?? 0, lotNumber: "", areaSqm: "", price: "", status: "available",
    polygon: "", elevation: "0", notes: "", modelIds: [],
  });

  const head = (
    <PageHead title="Lots" sub={project ? `${rows.length} lots in ${project.blocks.length} ${project.blocks.length === 1 ? "block" : "blocks"}` : undefined}
      actions={project && project.blocks.length > 0 && <button className="btn primary" onClick={newLot}><Icon name="plus" />New lot</button>} />
  );

  if (error && !project) return <>{head}<ErrorState message={error} onRetry={reload} /></>;
  if (!project) return (
    <>{head}
      <div className="tools"><Skeleton h={40} w={280} r={8} /><Skeleton h={40} w={320} r={8} /></div>
      <SkeletonRows n={8} />
    </>
  );
  if (!project.blocks.length) return <>{head}<EmptyState icon="folder" title="This project has no blocks yet" text={isAdmin ? "Add a block under Projects, then come back to add its lots." : "Ask an admin to add blocks to this project."} /></>;

  const viewToggle = (
    <div className="segs icons" role="radiogroup" aria-label="View">
      <button role="radio" aria-checked={view === "table"} className={view === "table" ? "on" : ""} onClick={() => setView("table")}><Icon name="table" /><span>{phone ? "List" : "Table"}</span></button>
      <button role="radio" aria-checked={view === "plan"} className={view === "plan" ? "on" : ""} onClick={() => setView("plan")}><Icon name="map" /><span>Plan</span></button>
    </div>
  );
  const actionsFor = (l: Row) => [
    { label: "Edit lot", icon: <Icon name="edit" />, onSelect: () => setOpenId(l.id) },
    "sep" as const,
    ...STATUSES.filter((s) => s !== l.status).map((s) => ({ label: `Mark ${s}`, icon: <span className={`st-dot st-${s}`} />, onSelect: () => changeStatus([l.id], s) })),
    ...(isAdmin ? ["sep" as const, { label: "Delete lot", icon: <Icon name="trash" />, danger: true, onSelect: () => remove(l) }] : []),
  ];

  return (
    <>
      {head}
      <div className="tools">
        <div className="qbox">
          <Icon name="search" />
          <input className="input" type="search" placeholder="Search lot or block" aria-label="Search lots" value={q} onChange={(e) => setQ(e.target.value)} data-page-search
            onKeyDown={(e) => { if (e.key === "Escape" && q) { e.stopPropagation(); setQ(""); } }} />
          {!phone && !q && <kbd>/</kbd>}
        </div>
        <div className="segs" role="radiogroup" aria-label="Filter by status">
          {(["all", ...STATUSES] as const).map((k) => (
            <button key={k} role="radio" aria-checked={status === k} className={status === k ? "on" : ""} onClick={() => setStatus(k)}>
              {k !== "all" && <span className={`st-dot st-${k}`} aria-hidden="true" />}
              <span>{k === "all" ? "All" : statusLabel(k)}</span><b className="num">{k === "all" ? Object.values(counts).reduce((a, b) => a + b, 0) : counts[k]}</b>
            </button>
          ))}
        </div>
        <div className="tool-row">
          {project.blocks.length > 1 && (
            <label className="select-wrap"><span className="sr-only">Block</span>
              <select className="input" value={block} onChange={(e) => setBlock(e.target.value === "all" ? "all" : Number(e.target.value))}>
                <option value="all">All blocks</option>
                {project.blocks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </label>
          )}
          {(phone || view === "plan") && (
            <label className="select-wrap"><span className="sr-only">Sort by</span>
              <select className="input" value={`${sort.key}:${sort.dir}`} onChange={(e) => { const [key, dir] = e.target.value.split(":"); setSort({ key: key as SortKey, dir: Number(dir) as 1 | -1 }); }}>
                <option value="lot:1">Lot number</option>
                <option value="price:1">Price, low to high</option>
                <option value="price:-1">Price, high to low</option>
                <option value="area:-1">Largest first</option>
                <option value="status:1">Status</option>
              </select>
            </label>
          )}
          {!phone && <><span className="grow" />{viewToggle}</>}
        </div>
      </div>

      <div className="result-line">
        <p aria-live="polite">{filtered ? <>Showing <b>{shown.length}</b> of {rows.length} lots. <button className="linkbtn" onClick={clearFilters}>Clear filters</button></> : <>{rows.length} lots</>}</p>
        {phone && viewToggle}
      </div>

      {!rows.length ? (
        <EmptyState icon="lots" title="No lots in this project yet" text="Add the first lot, then draw its shape on the plan." action={<button className="btn primary" onClick={newLot}><Icon name="plus" />Add the first lot</button>} />
      ) : view === "plan" ? (
        <div className="box plan-card">
          <SitePlan project={project} rows={rows} visible={new Set(shown.map((r) => r.id))} selected={selected} onOpen={(id) => setOpenId(id)} />
          <PlanLegend counts={counts} />
        </div>
      ) : !shown.length ? (
        <EmptyState icon="search" title="No lots match" text="Try another lot number, or clear the filters." action={<button className="btn" onClick={clearFilters}>Clear filters</button>} />
      ) : phone ? (
        <ul className="lot-cards">
          {shown.map((l) => (
            <li key={l.id} className={`lot-card${selected.has(l.id) ? " sel" : ""}`}>
              <label className="check"><input type="checkbox" checked={selected.has(l.id)} onChange={() => toggle(l.id)} aria-label={`Select lot ${l.lotNumber}`} /></label>
              <button className="lot-card-main" onClick={() => setOpenId(l.id)} aria-label={`Edit lot ${l.lotNumber}`}>
                <span className="lc-top"><b className="mono">{l.lotNumber}</b><span className="muted">{l.blockName}</span></span>
                <span className="lc-meta num">{fmtNum(l.areaSqm)} sqm · {formatPrice(l.price)}</span>
              </button>
              <StatusMenu status={l.status} label={`Change status of lot ${l.lotNumber}`} onChange={(s) => changeStatus([l.id], s)} />
            </li>
          ))}
        </ul>
      ) : (
        <div className="box table-card">
          <table className="grid">
            <thead>
              <tr>
                <th className="col-check"><input type="checkbox" checked={allShown} ref={(el) => { if (el) el.indeterminate = !allShown && shown.some((r) => selected.has(r.id)); }}
                  onChange={() => setSelected(allShown ? new Set() : new Set(shown.map((r) => r.id)))} aria-label="Select all shown lots" /></th>
                <th aria-sort={ariaSort("lot")}><SortBtn on={sort.key === "lot"} dir={sort.dir} onClick={() => sortBy("lot")}>Lot</SortBtn></th>
                <th aria-sort={ariaSort("area")} className="r"><SortBtn on={sort.key === "area"} dir={sort.dir} onClick={() => sortBy("area")}>Area</SortBtn></th>
                <th aria-sort={ariaSort("price")} className="r"><SortBtn on={sort.key === "price"} dir={sort.dir} onClick={() => sortBy("price")}>Price</SortBtn></th>
                <th aria-sort={ariaSort("status")}><SortBtn on={sort.key === "status"} dir={sort.dir} onClick={() => sortBy("status")}>Status</SortBtn></th>
                <th className="hide-md">House models</th>
                <th className="col-act"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {shown.map((l) => (
                <tr key={l.id} className={selected.has(l.id) ? "sel" : ""} onClick={(e) => { if (!(e.target as HTMLElement).closest("button,input,a,label")) setOpenId(l.id); }}>
                  <td className="col-check"><input type="checkbox" checked={selected.has(l.id)} onChange={() => toggle(l.id)} aria-label={`Select lot ${l.lotNumber}`} /></td>
                  <td><button className="lot-link" onClick={() => setOpenId(l.id)}><b className="mono">{l.lotNumber}</b><small>{l.blockName}</small></button></td>
                  <td className="r num">{fmtNum(l.areaSqm)} <small className="muted">sqm</small></td>
                  <td className="r"><PriceCell lot={l} onSave={(p) => savePrice(l, p)} /></td>
                  <td><StatusMenu status={l.status} label={`Change status of lot ${l.lotNumber}`} onChange={(s) => changeStatus([l.id], s)} /></td>
                  <td className="hide-md">
                    {(l.modelIds ?? []).length ? (
                      <span className="model-stack" title={(l.modelIds ?? []).map((id) => modelName.get(id)?.name).filter(Boolean).join(", ")}>
                        {(l.modelIds ?? []).slice(0, 3).map((id) => { const m = modelName.get(id); return <span key={id} className="ms-thumb">{m?.thumbnailUrl ? <img src={m.thumbnailUrl} alt="" /> : <Icon name="home" />}</span>; })}
                        <span className="muted">{(l.modelIds ?? []).length}</span>
                      </span>
                    ) : <span className="muted">None</span>}
                  </td>
                  <td className="col-act"><Menu label={`Actions for lot ${l.lotNumber}`} button={<Icon name="more" />} items={actionsFor(l)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selected.size > 0 && (
        <div className="bulkbar" role="region" aria-label="Bulk actions">
          <span className="bulk-count"><b className="num">{selected.size}</b> selected</span>
          <span className="bulk-sep" />
          {STATUSES.map((s) => (
            <button key={s} className="btn sm on-dark" onClick={async () => { await changeStatus([...selected], s); setSelected(new Set()); }}>
              <span className={`st-dot st-${s}`} aria-hidden="true" />{phone ? statusLabel(s) : `Mark ${s}`}
            </button>
          ))}
          <button className="btn icon on-dark" aria-label="Clear selection" title="Clear selection" onClick={() => setSelected(new Set())}><Icon name="x" /></button>
        </div>
      )}

      {(editing || creating) && models && (
        <LotEditor
          key={editing?.id ?? "new"}
          initial={editing ? lotToForm(editing) : creating!}
          project={project} rows={rows} models={models} isAdmin={isAdmin}
          hasNext={!!editing && shown.findIndex((r) => r.id === editing.id) < shown.length - 1 && shown.some((r) => r.id === editing.id)}
          onClose={() => { setOpenId(null); setCreating(null); }}
          onSave={(body, andNext) => save(body, andNext, editing?.id)}
          onDelete={async () => { if (editing && (await remove(editing))) setOpenId(null); }}
        />
      )}
    </>
  );
}

function SortBtn({ on, dir, onClick, children }: { on: boolean; dir: 1 | -1; onClick: () => void; children: string }) {
  return (
    <button className={`sort${on ? " on" : ""}`} onClick={onClick}>
      {children}<span className="sort-ico" aria-hidden="true">{on ? (dir === 1 ? "↑" : "↓") : "↕"}</span>
    </button>
  );
}

/** Price that turns into an input on click. Enter saves, Esc cancels. */
function PriceCell({ lot, onSave }: { lot: Lot; onSave: (p: number) => void }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (editing) ref.current?.select(); }, [editing]);
  if (!editing) return (
    <button className="price-btn num" title="Click to change the price" aria-label={`Price ${formatPrice(lot.price)}. Click to change`} onClick={() => { setV(String(lot.price)); setEditing(true); }}>
      {formatPrice(lot.price)}<Icon name="edit" />
    </button>
  );
  const done = (save: boolean) => { setEditing(false); if (save) onSave(Number(v)); };
  return (
    <span className="price-edit">
      <span aria-hidden="true">₱</span>
      <input ref={ref} className="input num" type="number" inputMode="decimal" min="0" value={v} aria-label={`New price for lot ${lot.lotNumber}`}
        onChange={(e) => setV(e.target.value)} onBlur={() => done(true)}
        onKeyDown={(e) => { if (e.key === "Enter") done(true); if (e.key === "Escape") { e.stopPropagation(); done(false); } }} />
    </span>
  );
}
