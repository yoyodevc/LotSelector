import { api, fetchProject, formatPrice, type InquiryRow, type Project } from "../api";
import type { Go } from "./Admin";
import { describe, type AuditRow } from "./AdminAudit";
import { Avatar, EmptyState, ErrorState, PageHead, Skeleton, compactPrice, fmtNum, timeAgo, useLoad } from "./ui";

interface Stats {
  totalLots: number; available: number; reserved: number; sold: number;
  soldValue: number; reservedValue: number; availableValue: number; totalArea: number; newInquiries: number;
}

export function AdminDashboard({ projectId, go, isAdmin }: { projectId: number | null; go: Go; isAdmin: boolean }) {
  const stats = useLoad<Stats>(() => api(`/api/admin/stats${projectId ? `?projectId=${projectId}` : ""}`), [projectId]);
  const project = useLoad<Project | null>(() => (projectId ? fetchProject(projectId) : Promise.resolve(null)), [projectId]);
  const inbox = useLoad<InquiryRow[]>(() => api("/api/inquiries?status=new"), []);
  const activity = useLoad<AuditRow[]>(() => (isAdmin ? api<AuditRow[]>("/api/admin/audit") : Promise.resolve([])), [isAdmin]);

  const s = stats.data;
  const head = <PageHead title="Dashboard" sub={project.data?.name ?? "All projects"} />;
  if (stats.error && !s) return <>{head}<ErrorState message={stats.error} onRetry={stats.reload} /></>;

  const reservations = (inbox.data ?? []).filter((r) => r.type === "reservation");
  const questions = (inbox.data ?? []).filter((r) => r.type === "inquiry");
  const pct = (n: number) => (s && s.totalLots ? (n / s.totalLots) * 100 : 0);
  const totalValue = s ? s.soldValue + s.reservedValue + s.availableValue : 0;

  return (
    <>
      {head}
      <section className="figures" aria-label="Summary">
        <Kpi n={inbox.data ? reservations.length : null} label="Reservations to approve" sub={reservations.length ? `Oldest from ${timeAgo(reservations[reservations.length - 1].createdAt)}` : "None waiting"} onClick={() => go("inquiries")} />
        <Kpi n={inbox.data ? questions.length : null} label="Unanswered questions" sub={questions.length ? `Latest from ${timeAgo(questions[0].createdAt)}` : "None waiting"} onClick={() => go("inquiries")} />
        <Kpi n={s ? s.available : null} label="Lots available" sub={s ? `Out of ${s.totalLots}` : ""} onClick={() => go("lots")} />
        <Kpi n={s ? s.sold : null} label="Lots sold" sub={s ? `${s.reserved} more on reservation` : ""} onClick={() => go("lots")} />
      </section>

      <div className="dash-grid">
        <section className="box pad-card stock" aria-labelledby="stock-h">
          <div className="card-head"><h2 id="stock-h">Inventory</h2>{s && <span className="muted num">{s.totalLots} lots · {fmtNum(s.totalArea)} sqm</span>}</div>
          {s ? (s.totalLots ? (
            <div className="stock-body">
              <div className="sbar lg" role="img" aria-label={`${s.available} available, ${s.reserved} reserved, ${s.sold} sold`}>
                <span className="sold" style={{ width: `${pct(s.sold)}%` }} />
                <span className="reserved" style={{ width: `${pct(s.reserved)}%` }} />
                <span className="available" style={{ width: `${pct(s.available)}%` }} />
              </div>
              <ul className="stock-legend">
                {([["available", "Available", s.available, s.availableValue], ["reserved", "Reserved", s.reserved, s.reservedValue], ["sold", "Sold", s.sold, s.soldValue]] as const).map(([k, label, n, v]) => (
                  <li key={k}>
                    <span className={`legend-sw ${k}`} aria-hidden="true" />
                    <span className="sl-label">{label}</span>
                    <b className="num">{n}</b>
                    <span className="sl-pct num">{fmtNum(pct(n))}%</span>
                    <span className="sl-val num" title={formatPrice(v)}>{compactPrice(v)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : <EmptyState icon="lots" title="No lots in this project yet" action={<button className="btn" onClick={() => go("lots")}>Add lots</button>} />) : <div className="stock-body"><Skeleton h={10} /><div className="skel-rows"><Skeleton h={22} /><Skeleton h={22} /><Skeleton h={22} /></div></div>}
        </section>

        <section className="box pad-card" aria-labelledby="value-h">
          <div className="card-head"><h2 id="value-h">Sales value</h2></div>
          {s ? (
            <dl className="value-list">
              <div className="v-main"><dt>Total sales</dt><dd className="num" title={formatPrice(s.soldValue)}>{compactPrice(s.soldValue)}</dd><small>{totalValue ? `${fmtNum((s.soldValue / totalValue) * 100)}% of total list value` : ""}</small></div>
              <div><dt>Reserved</dt><dd className="num" title={formatPrice(s.reservedValue)}>{compactPrice(s.reservedValue)}</dd></div>
              <div><dt>Unsold inventory</dt><dd className="num" title={formatPrice(s.availableValue)}>{compactPrice(s.availableValue)}</dd></div>
              <div><dt>Average price per sqm</dt><dd className="num">{s.totalArea ? formatPrice(totalValue / s.totalArea) : "–"}</dd></div>
            </dl>
          ) : <div className="skel-rows"><Skeleton h={44} /><Skeleton h={28} /><Skeleton h={28} /></div>}
        </section>

        <section className="box pad-card" aria-labelledby="reply-h">
          <div className="card-head"><h2 id="reply-h">Waiting for a reply</h2>{(inbox.data?.length ?? 0) > 0 && <button className="linkbtn" onClick={() => go("inquiries")}>View all</button>}</div>
          {inbox.data ? (inbox.data.length ? (
            <ul className="reply-list">
              {inbox.data.slice(0, 5).map((r) => (
                <li key={r.id}>
                  <button className="reply-row" onClick={() => go("inquiries", r.id)}>
                    <Avatar email={r.email} size={34} />
                    <span className="reply-main"><b>{r.name}</b><small><span className={`type ${r.type}`}>{r.type === "reservation" ? "Reservation" : "Question"}</span> Lot {r.lot.lotNumber} · {r.lot.block.name}</small></span>
                    <time className="muted">{timeAgo(r.createdAt)}</time>
                  </button>
                </li>
              ))}
            </ul>
          ) : <EmptyState icon="check" title="No new inquiries" text="New questions and reservation requests will appear here." />) : <div className="skel-rows"><Skeleton h={44} /><Skeleton h={44} /><Skeleton h={44} /></div>}
        </section>

        <section className="box pad-card" aria-labelledby="blocks-h">
          <div className="card-head"><h2 id="blocks-h">Blocks</h2></div>
          {project.data ? (project.data.blocks.length ? (
            <ul className="blk-list">
              {project.data.blocks.map((b) => {
                const n = (k: string) => b.lots.filter((l) => l.status === k).length, t = b.lots.length || 1;
                const done = n("sold") + n("reserved");
                return (
                  <li key={b.id}>
                    <div className="blk-top"><b>{b.name}</b><span className="muted num">{b.lots.length ? `${done} of ${b.lots.length} sold or reserved` : "No lots"}</span></div>
                    <div className="sbar" role="img" aria-label={`${b.name}: ${n("available")} available, ${n("reserved")} reserved, ${n("sold")} sold`}>
                      <span className="sold" style={{ width: `${(n("sold") / t) * 100}%` }} />
                      <span className="reserved" style={{ width: `${(n("reserved") / t) * 100}%` }} />
                      <span className="available" style={{ width: `${(n("available") / t) * 100}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : <EmptyState icon="folder" title="No blocks yet" />) : <div className="skel-rows"><Skeleton h={30} /><Skeleton h={30} /><Skeleton h={30} /></div>}
        </section>

        {isAdmin && (
          <section className="box pad-card span-2" aria-labelledby="act-h">
            <div className="card-head"><h2 id="act-h">Recent activity</h2><button className="linkbtn" onClick={() => go("audit")}>View all</button></div>
            {activity.data ? (activity.data.length ? (
              <ul className="activity">
                {activity.data.slice(0, 6).map((a) => (
                  <li key={a.id}><Avatar email={a.userEmail} size={28} /><span className="act-text">{describe(a)}</span><time className="muted">{timeAgo(a.createdAt)}</time></li>
                ))}
              </ul>
            ) : <EmptyState icon="activity" title="No activity yet" text="Changes made by staff will show up here." />) : <div className="skel-rows"><Skeleton h={28} /><Skeleton h={28} /></div>}
          </section>
        )}
      </div>
    </>
  );
}

function Kpi({ n, label, sub, onClick }: { n: number | null; label: string; sub: string; onClick: () => void }) {
  return (
    <button className="figure" onClick={onClick}>
      <span className="fig-label">{label}</span>
      <span className="fig-n num">{n ?? <Skeleton h={28} w={40} />}</span>
      <span className="fig-sub">{sub}</span>
    </button>
  );
}
