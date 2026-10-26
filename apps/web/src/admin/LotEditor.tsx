import { useMemo, useRef, useState } from "react";
import { confirmDialog } from "../components/Dialogs";
import { Icon } from "../components/Icon";
import { formatPrice, type HouseModel, type Lot, type Project, type Status } from "../api";
import { lotDims } from "../store";
import { PolygonEditor } from "./PolygonEditor";
import { Drawer, STATUSES, statusLabel, fmtNum } from "./ui";

export interface LotForm {
  id?: number;
  blockId: number;
  lotNumber: string;
  areaSqm: string;
  price: string;
  status: Status;
  polygon: string; // one "x, z" per line
  elevation: string;
  notes: string;
  modelIds: number[];
}

export const polyToText = (p: number[][]) => p.map(([x, z]) => `${x}, ${z}`).join("\n");
export function textToPoly(t: string): number[][] | null {
  const pts = t.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => l.split(/[\s,;]+/).map(Number));
  return pts.length >= 3 && pts.every((p) => p.length === 2 && p.every(Number.isFinite)) ? pts : null;
}
export function polyArea(p: number[][]) {
  let s = 0;
  p.forEach(([x1, z1], i) => {
    const [x2, z2] = p[(i + 1) % p.length];
    s += x1 * z2 - x2 * z1;
  });
  return Math.abs(s) / 2;
}
export const lotToForm = (l: Lot): LotForm => ({
  id: l.id, blockId: l.blockId, lotNumber: l.lotNumber, areaSqm: String(l.areaSqm), price: String(l.price), status: l.status,
  polygon: polyToText(l.polygon), elevation: String(l.elevation), notes: l.notes ?? "", modelIds: l.modelIds ?? [],
});

type Rows = (Lot & { blockName: string })[];

/** Drawer for adding or editing one lot. Calls onSave with the request body; the parent does the request. */
export function LotEditor({ initial, project, rows, models, isAdmin, hasNext, onClose, onSave, onDelete }: {
  initial: LotForm; project: Project; rows: Rows; models: HouseModel[]; isAdmin: boolean; hasNext: boolean;
  onClose: () => void; onSave: (body: object, andNext: boolean) => Promise<boolean>; onDelete: () => void;
}) {
  const [form, setForm] = useState(initial);
  const [textMode, setTextMode] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const set = (p: Partial<LotForm>) => setForm((f) => ({ ...f, ...p }));
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);

  const poly = textToPoly(form.polygon);
  const shapeArea = poly ? polyArea(poly) : 0;
  const dims = poly ? lotDims(poly) : null;
  const price = Number(form.price), area = Number(form.areaSqm);

  const errors = useMemo(() => {
    const e: Partial<Record<"lotNumber" | "price" | "areaSqm" | "polygon", string>> = {};
    const num = form.lotNumber.trim();
    if (!num) e.lotNumber = "Give the lot a number, like A-3.";
    else if (rows.some((r) => r.id !== form.id && r.blockId === form.blockId && r.lotNumber.toLowerCase() === num.toLowerCase())) e.lotNumber = `Lot ${num} already exists in this block.`;
    if (!(price > 0)) e.price = "Enter a price above zero.";
    if (!(area > 0)) e.areaSqm = "Enter the lot area in square meters.";
    if (!poly) e.polygon = textMode ? "Use one 'x, z' pair per line, at least 3 lines." : "Place at least 3 corners on the plan.";
    return e;
  }, [form, rows, price, area, poly, textMode]);
  const show = (k: keyof typeof errors) => (tried ? errors[k] : undefined);

  const close = async () => {
    if (dirty && !(await confirmDialog({ title: "Discard your changes?", message: "You have edits on this lot that are not saved yet.", confirmLabel: "Discard changes", danger: true }))) return;
    onClose();
  };

  const submit = async (andNext: boolean) => {
    setTried(true);
    if (Object.keys(errors).length) {
      setTimeout(() => formRef.current?.querySelector<HTMLElement>("[aria-invalid='true']")?.focus(), 0);
      return;
    }
    setBusy(true);
    const ok = await onSave({ ...form, lotNumber: form.lotNumber.trim(), polygon: poly, areaSqm: area, price, elevation: Number(form.elevation) || 0 }, andNext);
    if (!ok) setBusy(false);
  };

  const title = form.id ? `Lot ${initial.lotNumber}` : "New lot";
  const blockName = project.blocks.find((b) => b.id === form.blockId)?.name;
  return (
    <Drawer wide title={title} sub={form.id ? `${blockName} · ${dirty ? "Unsaved changes" : "All changes saved"}` : "Fill in the details, then draw the shape."} onClose={close} labelId="lot-editor-title"
      footer={<>
        {form.id && isAdmin && <button type="button" className="btn ghost danger-text" onClick={onDelete}><Icon name="trash" />Delete</button>}
        <span className="grow" />
        <button type="button" className="btn hide-phone" onClick={close}>Cancel</button>
        {form.id && hasNext && <button type="button" className="btn" disabled={busy} onClick={() => submit(true)}>Save and next</button>}
        <button type="submit" form="lot-form" className="btn primary" disabled={busy}>{busy ? <><span className="spin" />Saving</> : form.id ? "Save lot" : "Add lot"}</button>
      </>}>
      <form id="lot-form" ref={formRef} className="form" noValidate onSubmit={(e) => { e.preventDefault(); submit(false); }}>
        {tried && Object.keys(errors).length > 0 && (
          <p className="banner error" role="alert"><Icon name="alert" />Fix {Object.keys(errors).length === 1 ? "the field" : `${Object.keys(errors).length} fields`} marked below to save this lot.</p>
        )}

        <section className="fsec">
          <h3 className="fsec-title">Details</h3>
          <div className="fgrid">
            <div className="field">
              <label htmlFor="lot-block">Block</label>
              <select id="lot-block" className="input" value={form.blockId} onChange={(e) => set({ blockId: Number(e.target.value) })}>
                {project.blocks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="lot-number">Lot number</label>
              <input id="lot-number" className="input mono" value={form.lotNumber} onChange={(e) => set({ lotNumber: e.target.value })} placeholder="A-3" data-autofocus={form.id ? undefined : true}
                aria-invalid={!!show("lotNumber")} aria-describedby={show("lotNumber") ? "err-num" : undefined} />
              {show("lotNumber") && <span id="err-num" className="ferr">{errors.lotNumber}</span>}
            </div>
          </div>
        </section>

        <section className="fsec">
          <h3 className="fsec-title">Price and status</h3>
          <div className="field">
            <label htmlFor="lot-price">Price</label>
            <div className="input-wrap prefix"><span className="input-pre" aria-hidden="true">₱</span>
              <input id="lot-price" className="input num" type="number" inputMode="decimal" min="0" step="any" value={form.price} onChange={(e) => set({ price: e.target.value })}
                aria-invalid={!!show("price")} aria-describedby="price-hint" />
            </div>
            <span id="price-hint" className={show("price") ? "ferr" : "hint"}>{show("price") ?? (price > 0 && area > 0 ? `${formatPrice(price / area)} per sqm` : "Total contract price, before fees.")}</span>
          </div>
          <div className="field">
            <span className="flabel" id="status-label">Status</span>
            <div className="status-pick" role="radiogroup" aria-labelledby="status-label">
              {STATUSES.map((s) => (
                <label key={s} className={`sp sp-${s}${form.status === s ? " on" : ""}`}>
                  <input type="radio" name="lot-status" value={s} checked={form.status === s} onChange={() => set({ status: s })} />
                  <span className="st-dot" aria-hidden="true" />
                  <span className="sp-text"><b>{statusLabel(s)}</b><small>{s === "available" ? "Buyers can reserve it" : s === "reserved" ? "On hold for a buyer" : "Deal closed"}</small></span>
                </label>
              ))}
            </div>
          </div>
        </section>

        <section className="fsec">
          <div className="fsec-head">
            <h3 className="fsec-title">Shape and area</h3>
            <button type="button" className="btn ghost sm" aria-pressed={textMode} onClick={() => setTextMode(!textMode)}>{textMode ? "Draw on the plan" : "Edit points as text"}</button>
          </div>
          {textMode ? (
            <div className="field">
              <label htmlFor="lot-poly">Corner points, one "x, z" pair in meters per line</label>
              <textarea id="lot-poly" className="input mono" rows={6} value={form.polygon} onChange={(e) => set({ polygon: e.target.value })} aria-invalid={!!show("polygon")} />
            </div>
          ) : (
            <PolygonEditor
              points={(poly ?? []) as [number, number][]}
              others={rows.filter((r) => r.id !== form.id).map((r) => r.polygon)}
              onChange={(p) => set({ polygon: polyToText(p) })}
            />
          )}
          {show("polygon") && <span className="ferr">{errors.polygon}</span>}
          <div className="readout" aria-live="polite">
            <span><small>From shape</small><b className="num">{poly ? `${fmtNum(shapeArea, 1)} sqm` : "Not drawn"}</b></span>
            <span><small>Frontage</small><b className="num">{dims ? `${fmtNum(dims.frontage, 1)} m` : "–"}</b></span>
            <span><small>Depth</small><b className="num">{dims ? `${fmtNum(dims.depth, 1)} m` : "–"}</b></span>
          </div>
          <div className="fgrid">
            <div className="field">
              <label htmlFor="lot-area">Area in sqm</label>
              <input id="lot-area" className="input num" type="number" inputMode="decimal" min="0" step="any" value={form.areaSqm} onChange={(e) => set({ areaSqm: e.target.value })}
                aria-invalid={!!show("areaSqm")} aria-describedby="area-hint" />
              {show("areaSqm") ? <span id="area-hint" className="ferr">{errors.areaSqm}</span>
                : poly && Math.abs(shapeArea - area) > 0.05 ? (
                  <button type="button" id="area-hint" className="linkbtn" onClick={() => set({ areaSqm: shapeArea.toFixed(1) })}>Use the drawn area, {fmtNum(shapeArea, 1)} sqm</button>
                ) : <span id="area-hint" className="hint">Titled area. Matches the drawn shape.</span>}
            </div>
            <div className="field">
              <label htmlFor="lot-elev">Ground level in meters</label>
              <input id="lot-elev" className="input num" type="number" inputMode="decimal" step="any" value={form.elevation} onChange={(e) => set({ elevation: e.target.value })} />
              <span className="hint">Used by the 3D map. Leave at 0 if unsure.</span>
            </div>
          </div>
        </section>

        <section className="fsec">
          <div className="fsec-head">
            <h3 className="fsec-title">House models that fit</h3>
            <span className="hint">{form.modelIds.length} of {models.length} picked</span>
          </div>
          {models.length ? (
            <div className="model-pick">
              {models.map((m) => {
                const on = form.modelIds.includes(m.id);
                return (
                  <label key={m.id} className={`mp${on ? " on" : ""}`}>
                    <input type="checkbox" checked={on} onChange={(e) => set({ modelIds: e.target.checked ? [...form.modelIds, m.id] : form.modelIds.filter((x) => x !== m.id) })} />
                    <span className="mp-thumb">{m.thumbnailUrl ? <img src={m.thumbnailUrl} alt="" /> : <Icon name="home" />}</span>
                    <span className="mp-text"><b>{m.name}</b><small className="num">{fmtNum(m.floorAreaSqm)} sqm · {m.bedrooms} bed</small></span>
                    <span className="mp-check" aria-hidden="true"><Icon name="check" /></span>
                  </label>
                );
              })}
            </div>
          ) : <p className="hint">No house models yet. Add them under House models, then link them here.</p>}
        </section>

        <section className="fsec">
          <div className="field">
            <label htmlFor="lot-notes" className="fsec-title as-label">Notes</label>
            <textarea id="lot-notes" className="input" rows={3} value={form.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Anything the sales team should know, like a corner lot or a pending title." />
          </div>
        </section>
      </form>
    </Drawer>
  );
}
