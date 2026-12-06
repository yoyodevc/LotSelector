import { useEffect, useRef, useState } from "react";
import { fetchLot, formatPrice, type LotDetail } from "../api";
import { useStore, lotDims, fmtM } from "../store";
import { InquiryModal } from "./InquiryModal";
import { Icon } from "./Icon";
import { effectiveModel } from "../scene/HouseViews";
import { houseIfLoaded, placeOnLot } from "../scene/houses";

function monthly(price: number, downPct: number, years: number, ratePct: number) {
  const loan = price * (1 - downPct / 100), n = years * 12, r = ratePct / 100 / 12;
  if (loan <= 0 || n <= 0) return 0;
  return r === 0 ? loan / n : (loan * r) / (1 - Math.pow(1 + r, -n));
}

export function LotDrawer() {
  const selectedId = useStore((s) => s.selectedId);
  const preview = useStore((s) => s.preview);
  const modelLoads = useStore((s) => s.modelLoads);
  // phones: the sheet starts as a peek (number, status, price) so the map stays in view, and drags open
  const [sheet, setSheet] = useState<"peek" | "open">("peek");
  const aside = useRef<HTMLElement>(null);
  const drag = useRef<{ y: number; h: number; moved: boolean } | null>(null);
  const [lot, setLot] = useState<LotDetail | null>(null);
  const [error, setError] = useState("");
  const [inquiryOpen, setInquiryOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [est, setEst] = useState({ down: "20", years: "10", rate: "7" });
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    setInquiryOpen(false);
    setCopied(false);
    setLot(null);
    setError("");
    setSheet("peek");
    if (selectedId == null) return;
    let cancelled = false;
    fetchLot(selectedId)
      .then((l) => !cancelled && setLot(l))
      .catch((e) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  useEffect(() => {
    if (selectedId == null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector(".modal-backdrop")) return;
      useStore.getState().select(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId]);

  // move focus to the lot name when a new lot loads, so keyboard and screen reader users land on it
  useEffect(() => {
    if (lot) heading.current?.focus({ preventScroll: true });
  }, [lot]);

  if (selectedId == null) return null;
  const { select, setPreview, setModalModel } = useStore.getState();
  const shownModel = lot ? effectiveModel({ ...lot, modelIds: lot.models.map((m) => m.id) }, preview, lot.models) : null;

  const onGripDown = (e: React.PointerEvent) => {
    if (!aside.current || window.innerWidth >= 720) return;
    drag.current = { y: e.clientY, h: aside.current.getBoundingClientRect().height, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onGripMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || !aside.current) return;
    const dy = e.clientY - d.y;
    if (Math.abs(dy) > 4) d.moved = true;
    if (!d.moved) return;
    aside.current.style.transition = "none";
    aside.current.style.height = `${Math.max(96, Math.min(window.innerHeight * 0.78, d.h - dy))}px`;
  };
  const onGripUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || !aside.current) return;
    aside.current.style.transition = "";
    aside.current.style.height = "";
    // a tap toggles; a drag goes where it was heading
    if (!d.moved) setSheet(sheet === "peek" ? "open" : "peek");
    else setSheet(e.clientY - d.y < -24 ? "open" : e.clientY - d.y > 24 ? "peek" : sheet);
  };
  const dims = lot ? lotDims(lot.polygon) : null;
  const pay = lot ? monthly(lot.price, Number(est.down) || 0, Number(est.years) || 0, Number(est.rate) || 0) : 0;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard refused: the URL bar already holds the link */
    }
  };

  return (
    <aside ref={aside} className={`overlay drawer ${sheet}`} aria-label="Lot details">
      <div className="sheet-grip" role="button" tabIndex={0} aria-label={sheet === "peek" ? "Show all lot details" : "Show less"} aria-expanded={sheet === "open"}
        onPointerDown={onGripDown} onPointerMove={onGripMove} onPointerUp={onGripUp} onPointerCancel={onGripUp}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setSheet(sheet === "peek" ? "open" : "peek"))}><span /></div>
      {error && <p className="error" style={{ padding: 18 }}>{error}</p>}
      {!lot && !error && <div className="skeleton" aria-label="Loading lot"><div /><div /><div /><div /></div>}
      {lot && dims && (
        <>
          <div className="drawer-head" onClick={() => sheet === "peek" && window.innerWidth < 720 && setSheet("open")}>
            <span className="label">{lot.block.name}</span>
            <h2 ref={heading} tabIndex={-1} className="mono" style={{ fontFamily: "var(--font)" }}>Lot {lot.lotNumber}</h2>
            <div className="row">
              <span className={`status ${lot.status}`}><span className={`swatch ${lot.status}`} aria-hidden="true" />{lot.status}</span>
              {lot.notes?.toLowerCase().includes("corner") && <span className="tag">Corner</span>}
              <b className="peek-price num">{formatPrice(lot.price)}</b>
            </div>
            <button className="quiet close" aria-label="Close lot details" onClick={(e) => { e.stopPropagation(); select(null); }}><Icon name="x" /></button>
          </div>
          <div className="drawer-body">
            <div className="facts">
              <div><span className="label">Lot area</span><b>{lot.areaSqm.toLocaleString()} sqm</b></div>
              <div><span className="label">Frontage × depth</span><b>{fmtM(dims.frontage)} × {fmtM(dims.depth)}</b></div>
              <div className="price"><span className="label">Price</span><b>{formatPrice(lot.price)}</b></div>
              <div><span className="label">Per sqm</span><b>{formatPrice(lot.price / lot.areaSqm)}</b></div>
            </div>

            {lot.status !== "sold" ? (
              <div className="actions">
                <button className="primary" onClick={() => setInquiryOpen(true)}>{lot.status === "available" ? "Reserve this lot" : "Ask about this lot"}</button>
                {lot.status === "available" && <button className="ghost" onClick={() => setInquiryOpen(true)}>Ask</button>}
                <button className="ghost" onClick={copyLink} aria-label="Copy link to this lot"><Icon name={copied ? "check" : "link"} />{copied ? "Copied" : ""}</button>
              </div>
            ) : (
              <p className="muted">This lot is sold. Similar lots nearby are shown in green on the map.</p>
            )}

            {lot.status !== "sold" && (
              <details className="est">
                <summary>
                  <span className="label">Monthly estimate</span>
                  <b>{formatPrice(pay)}</b>
                </summary>
                <div className="est-body">
                  <label htmlFor="est-down">Down %<input id="est-down" inputMode="decimal" value={est.down} onChange={(e) => setEst({ ...est, down: e.target.value })} /></label>
                  <label htmlFor="est-years">Years<input id="est-years" inputMode="numeric" value={est.years} onChange={(e) => setEst({ ...est, years: e.target.value })} /></label>
                  <label htmlFor="est-rate">Rate %<input id="est-rate" inputMode="decimal" value={est.rate} onChange={(e) => setEst({ ...est, rate: e.target.value })} /></label>
                  <p className="fine">Lot only, equal monthly payments. An estimate to help you plan, not a loan offer.</p>
                </div>
              </details>
            )}

            {lot.notes && <p className="notes">{lot.notes}</p>}

            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <span className="label">House models for this lot</span>
              {lot.models.length === 0 ? (
                <p className="muted">No house models are linked to this lot yet.</p>
              ) : (
                <ul className="models">
                  {lot.models.map((m) => {
                    const on = shownModel?.id === m.id;
                    const asset = houseIfLoaded(m.glbUrl);
                    const load = m.glbUrl ? modelLoads[m.glbUrl] : undefined;
                    const tight = on && asset && !asset.placeholder && !placeOnLot(lot.polygon, asset.size.x, asset.size.z).fits;
                    return (
                      <li key={m.id} className={on ? "active" : ""}>
                        <button className="thumb" onClick={() => setModalModel(m.id)} disabled={!m.glbUrl} aria-label={`View ${m.name} in 3D`}>
                          {m.thumbnailUrl ? <img src={m.thumbnailUrl} alt="" /> : <Icon name="home" />}
                        </button>
                        <div>
                          <strong>{m.name}</strong>
                          <div className="spec">{m.floorAreaSqm} sqm floor · {m.bedrooms} bed · {m.bathrooms} bath</div>
                          <div className="row">
                            <button className={on ? "small" : "small ghost"} aria-pressed={on} onClick={() => {
                                setPreview(on ? "none" : m.id);
                                // on a phone, drop the sheet to its peek so the house can be seen
                                if (!on && window.innerWidth < 720) setSheet("peek");
                              }} disabled={!m.glbUrl}>
                              <Icon name="home" />{on ? "On this lot" : "Place on lot"}
                            </button>
                            <button className="small quiet" onClick={() => setModalModel(m.id)} disabled={!m.glbUrl}><Icon name="cube" />3D</button>
                          </div>
                          {tight && <div className="spec">Wider than this lot allows, shown scaled down to fit.</div>}
                          {on && load?.error && <div className="spec">The 3D file could not be shown, so a plain block stands in.</div>}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </>
      )}
      {inquiryOpen && lot && (
        <InquiryModal lotId={lot.id} lotNumber={lot.lotNumber} canReserve={lot.status === "available"} onClose={() => setInquiryOpen(false)} />
      )}
    </aside>
  );
}
