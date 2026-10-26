import { useEffect, useMemo, useState } from "react";
import { confirmDialog, toast } from "../components/Dialogs";
import { Icon } from "../components/Icon";
import { api, fetchLot, formatPrice, type InquiryRow, type LotDetail } from "../api";
import type { Go } from "./Admin";
import { EmptyState, ErrorState, Menu, PageHead, Skeleton, SkeletonRows, StatusBadge, fmtDateTime, fmtNum, statusLabel, timeAgo, useLoad } from "./ui";

type Filter = "new" | "all" | "approved" | "handled" | "rejected";
const filters: [Filter, string][] = [["new", "New"], ["all", "All"], ["approved", "Approved"], ["handled", "Handled"], ["rejected", "Rejected"]];
const typeLabel = (t: InquiryRow["type"]) => (t === "reservation" ? "Reservation" : "Question");

export function AdminInquiries({ openId, setOpenId, go, onChanged, phone }: {
  openId: number | null; setOpenId: (id: number | null) => void; go: Go; onChanged: () => void; phone: boolean;
}) {
  const { data: all, error, reload, setData } = useLoad<InquiryRow[]>(() => api("/api/inquiries"), []);
  const [filter, setFilter] = useState<Filter>("new");
  const [type, setType] = useState<"all" | InquiryRow["type"]>("all");
  const [q, setQ] = useState("");

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (all ?? []).filter((r) => (filter === "all" || r.status === filter) && (type === "all" || r.type === type)
      && (!t || `${r.name} ${r.email} ${r.lot.block.name} ${r.lot.lotNumber}`.toLowerCase().includes(t)));
  }, [all, filter, type, q]);
  const count = (f: Filter) => (all ?? []).filter((r) => f === "all" || r.status === f).length;

  // on wide screens the first message is shown when nothing is picked, like a mail app
  const current = (all ?? []).find((r) => r.id === openId) ?? (!phone ? rows[0] : undefined) ?? null;

  const setStatus = async (r: InquiryRow, status: InquiryRow["status"]) => {
    const prev = r.status;
    setData((list) => list && list.map((x) => (x.id === r.id ? { ...x, status } : x)));
    try {
      await api(`/api/inquiries/${r.id}`, { method: "PATCH", json: { status } });
      const msg = status === "approved" ? `Reservation approved. Lot ${r.lot.lotNumber} is now reserved.` : status === "new" ? "Moved back to Needs reply" : `Marked ${status}`;
      // undoing an approval would not free the lot again, so only offer Undo for the other changes
      toast(msg, "ok", status === "approved" ? undefined : { label: "Undo", run: async () => { await api(`/api/inquiries/${r.id}`, { method: "PATCH", json: { status: prev } }); reload(); onChanged(); } });
    } catch (e: any) { toast(e.message, "error"); }
    reload();
    onChanged();
  };
  const remove = async (r: InquiryRow) => {
    if (!(await confirmDialog({ title: "Delete this inquiry?", message: `From ${r.name} about lot ${r.lot.lotNumber}. This cannot be undone.`, confirmLabel: "Delete inquiry", danger: true }))) return;
    try {
      await api(`/api/inquiries/${r.id}`, { method: "DELETE" });
      toast("Inquiry deleted");
      setOpenId(null);
      reload();
      onChanged();
    } catch (e: any) { toast(e.message, "error"); }
  };

  const head = <PageHead title="Inquiries" sub="Questions and reservation requests from buyers." />;
  if (error && !all) return <>{head}<ErrorState message={error} onRetry={reload} /></>;
  if (!all) return <>{head}<div className="inbox"><div className="inbox-list"><SkeletonRows n={6} h={76} /></div>{!phone && <div className="inbox-detail box"><Skeleton h={28} w="40%" /><Skeleton h={14} w="60%" /><Skeleton h={120} r={8} /></div>}</div></>;
  if (!all.length) return <>{head}<EmptyState icon="inbox" title="No inquiries yet" text="When buyers ask about a lot or request a reservation on the site map, it shows up here." action={<a className="btn" href="/map"><Icon name="map" />Open the site map</a>} /></>;

  const showDetail = !phone || openId != null;
  const showList = !phone || openId == null;

  return (
    <>
      {showList && head}
      <div className={`inbox${phone && openId != null ? " detail-only" : ""}`}>
        {showList && (
          <section className="inbox-list" aria-label="Inquiry list">
            <div className="inbox-tools">
              <div className="ftabs" role="radiogroup" aria-label="Filter by status">
                {filters.map(([k, label]) => (
                  <button key={k} role="radio" aria-checked={filter === k} className={`ftab${filter === k ? " on" : ""}`} onClick={() => setFilter(k)}>
                    {label}<span className="num">{count(k)}</span>
                  </button>
                ))}
              </div>
              <div className="tool-row">
                <div className="qbox grow">
                  <Icon name="search" />
                  <input className="input" type="search" placeholder="Search name, email or lot" aria-label="Search inquiries" value={q} onChange={(e) => setQ(e.target.value)} data-page-search />
                </div>
                <label className="select-wrap"><span className="sr-only">Type</span>
                  <select className="input" value={type} onChange={(e) => setType(e.target.value as any)}>
                    <option value="all">All types</option><option value="reservation">Reservations</option><option value="inquiry">Questions</option>
                  </select>
                </label>
              </div>
            </div>
            {rows.length ? (
              <ul className="msg-list">
                {rows.map((r) => (
                  <li key={r.id}>
                    <button className={`msg${current?.id === r.id ? " on" : ""}${r.status === "new" ? " unread" : ""}`} aria-current={current?.id === r.id ? "true" : undefined} onClick={() => setOpenId(r.id)}>
                      <span className="msg-dot" aria-label={r.status === "new" ? "Needs reply" : undefined} />
                      <span className="msg-body">
                        <span className="msg-top"><b>{r.name}</b><time dateTime={r.createdAt}>{timeAgo(r.createdAt)}</time></span>
                        <span className="msg-mid"><span className={`type ${r.type}`}>{typeLabel(r.type)}</span><span>Lot {r.lot.lotNumber}, {r.lot.block.name}</span>{r.status !== "new" && <span className={`pill ${r.status}`}>{statusLabel(r.status)}</span>}</span>
                        <span className="msg-snip">{r.message || "No message"}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState icon={filter === "new" ? "check" : "search"} title={filter === "new" && !q ? "No inquiries waiting" : "No results"}
                text={filter === "new" && !q ? "New inquiries will appear here." : "No inquiries match this filter."}
                action={filter !== "all" || q ? <button className="btn" onClick={() => { setFilter("all"); setQ(""); setType("all"); }}>Show all inquiries</button> : undefined} />
            )}
          </section>
        )}
        {showDetail && (current ? (
          <Detail key={current.id} r={current} phone={phone} onBack={() => setOpenId(null)} setStatus={setStatus} remove={remove} go={go} />
        ) : (
          <div className="inbox-detail box"><EmptyState icon="inbox" title="No inquiry selected" text="Select an inquiry from the list to view it." /></div>
        ))}
      </div>
    </>
  );
}

function Detail({ r, phone, onBack, setStatus, remove, go }: {
  r: InquiryRow; phone: boolean; onBack: () => void; setStatus: (r: InquiryRow, s: InquiryRow["status"]) => void; remove: (r: InquiryRow) => void; go: Go;
}) {
  const [lot, setLot] = useState<LotDetail | null>(null);
  useEffect(() => { fetchLot(r.lotId).then(setLot).catch(() => {}); }, [r.lotId, r.status]);
  const isNew = r.status === "new";
  const lotTaken = r.type === "reservation" && isNew && r.lot.status !== "available";
  const subject = encodeURIComponent(`About lot ${r.lot.lotNumber}, ${r.lot.block.name}`);

  return (
    <article className="inbox-detail box" aria-labelledby="inq-title">
      {phone && <button className="btn ghost back" onClick={onBack}><Icon name="chevron-left" />All inquiries</button>}
      <header className="inq-head">
        <div className="inq-who">
          <span className={`type ${r.type} lg`}>{typeLabel(r.type)}</span>
          <h2 id="inq-title" tabIndex={-1}>{r.name}</h2>
          <p className="muted">Received {fmtDateTime(r.createdAt)} · {timeAgo(r.createdAt)}</p>
        </div>
        <Menu label="More actions" button={<Icon name="more" />} items={[
          ...(!isNew ? [{ label: "Mark as unread", icon: <Icon name="undo" />, onSelect: () => setStatus(r, "new") }] : []),
          { label: "Delete inquiry", icon: <Icon name="trash" />, danger: true, onSelect: () => remove(r) },
        ]} />
      </header>

      <div className="contact">
        <a className="btn" href={`mailto:${r.email}?subject=${subject}`}><Icon name="mail" /><span className="ellipsis">{r.email}</span></a>
        {r.phone && <a className="btn" href={`tel:${r.phone.replace(/[^\d+]/g, "")}`}><Icon name="phone" />{r.phone}</a>}
      </div>

      <blockquote className={`inq-msg${r.message ? "" : " none"}`}>{r.message || "No message."}</blockquote>

      <section className="inq-lot" aria-label="Lot">
        <div className="inq-lot-head">
          <span className="label">Lot</span>
          <button className="linkbtn" onClick={() => go("lots", r.lotId)}>Open lot<Icon name="chevron" /></button>
        </div>
        {lot ? (
          <div className="inq-lot-body">
            <b className="big">Lot {lot.lotNumber}</b>
            <span className="muted">{lot.block.name}</span>
            <StatusBadge status={lot.status} />
            <dl className="lot-facts">
              <div><dt>Area</dt><dd className="num">{fmtNum(lot.areaSqm)} sqm</dd></div>
              <div><dt>Price</dt><dd className="num">{formatPrice(lot.price)}</dd></div>
              <div><dt>Models</dt><dd>{lot.models.length ? lot.models.map((m) => m.name).join(", ") : "None linked"}</dd></div>
            </dl>
          </div>
        ) : <Skeleton h={64} r={8} />}
      </section>

      <ol className="timeline" aria-label="History">
        <li><span className="tl-dot" /><span><b>Received</b> {fmtDateTime(r.createdAt)}</span></li>
        <li className={isNew ? "pending" : ""}><span className="tl-dot" /><span>{isNew ? <b>Waiting for a reply</b> : <><b>{statusLabel(r.status)}</b> by the sales team</>}</span></li>
      </ol>

      {isNew && (
        <footer className="inq-actions">
          {lotTaken && <p className="banner warn"><Icon name="alert" />Lot {r.lot.lotNumber} is already {r.lot.status}. Approving will not change the lot.</p>}
          {r.type === "reservation" ? (
            <>
              <button className="btn primary" onClick={() => setStatus(r, "approved")}><Icon name="check" />Approve reservation</button>
              <button className="btn" onClick={() => setStatus(r, "rejected")}><Icon name="x" />Reject</button>
              {!lotTaken && <span className="hint">Approving marks lot {r.lot.lotNumber} as reserved.</span>}
            </>
          ) : (
            <button className="btn primary" onClick={() => setStatus(r, "handled")}><Icon name="check" />Mark as handled</button>
          )}
        </footer>
      )}
    </article>
  );
}
