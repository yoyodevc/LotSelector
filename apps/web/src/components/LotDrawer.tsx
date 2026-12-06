import { useEffect, useRef, useState } from "react";
import { fetchLot, formatPrice, type LotDetail } from "../api";
import { useStore, lotDims, fmtM } from "../store";
import { InquiryModal } from "./InquiryModal";
import { Icon } from "./Icon";

function monthly(price: number, downPct: number, years: number, ratePct: number) {
  const loan = price * (1 - downPct / 100), n = years * 12, r = ratePct / 100 / 12;
  if (loan <= 0 || n <= 0) return 0;
  return r === 0 ? loan / n : (loan * r) / (1 - Math.pow(1 + r, -n));
}

export function LotDrawer() {
  const selectedId = useStore((s) => s.selectedId);
  const previewModelId = useStore((s) => s.previewModelId);
  const [lot, setLot] = useState<LotDetail | null>(null);
  const [error, setError] = useState("");
  const [inquiryOpen, setInquiryOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  // phones: the sheet can shrink to its header so the house placed on the lot is not hidden behind it
  const [collapsed, setCollapsed] = useState(false);
  const [est, setEst] = useState({ down: "20", years: "10", rate: "7" });
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    setInquiryOpen(false);
    setCopied(false);
    setCollapsed(false);
    setLot(null);
    setError("");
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
  const { select, setPreviewModel, setModalModel } = useStore.getState();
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
    <aside className={`overlay drawer${collapsed ? " collapsed" : ""}`} aria-label="Lot details">
      {error && <p className="error" style={{ padding: 18 }}>{error}</p>}
      {!lot && !error && <div className="skeleton" aria-label="Loading lot"><div /><div /><div /><div /></div>}
      {lot && dims && (
        <>
          <div className="drawer-head">
            <span className="label">{lot.block.name}</span>
            <h2 ref={heading} tabIndex={-1} className="mono" style={{ fontFamily: "var(--font)" }}>Lot {lot.lotNumber}</h2>
            <div className="row">
              <span className={`status ${lot.status}`}><span className={`swatch ${lot.status}`} aria-hidden="true" />{lot.status}</span>
              {lot.notes?.toLowerCase().includes("corner") && <span className="tag">Corner</span>}
            </div>
            <button className="quiet close" aria-label="Close lot details" onClick={() => select(null)}><Icon name="x" /></button>
            <button className="small ghost sheet-toggle" aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
              <Icon name={collapsed ? "expand" : "collapse"} />{collapsed ? "Show details" : "Hide details"}
            </button>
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
                    const on = previewModelId === m.id;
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
                                setPreviewModel(on ? null : m.id);
                                // on a phone, drop the sheet out of the way so the house can be seen
                                if (!on && window.innerWidth < 720) setCollapsed(true);
                              }} disabled={!m.glbUrl}>
                              <Icon name="home" />{on ? "On this lot" : "Place on lot"}
                            </button>
                            <button className="small quiet" onClick={() => setModalModel(m.id)} disabled={!m.glbUrl}><Icon name="cube" />3D</button>
                          </div>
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
