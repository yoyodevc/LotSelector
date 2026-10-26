import { useMemo, useState, type ReactNode } from "react";
import { Icon } from "../components/Icon";
import { api } from "../api";
import { Avatar, EmptyState, ErrorState, PageHead, SkeletonRows, fmtTime, personName, useLoad } from "./ui";

export interface AuditRow { id: number; userEmail: string; action: string; entity: string; entityId: number | null; detail: string | null; createdAt: string }

const parse = (d: string | null): Record<string, any> => { try { return d ? JSON.parse(d) ?? {} : {}; } catch { return {}; } };
const nouns: Record<string, string> = { lot: "lot", inquiry: "inquiry", house_model: "house model", project: "project", block: "block", user: "user" };

/** Turns one audit entry into a sentence, like "Admin marked lot A-3 as reserved". */
export function describe(r: AuditRow): ReactNode {
  const d = parse(r.detail);
  const who = <b>{personName(r.userEmail)}</b>;
  const noun = nouns[r.entity] ?? r.entity.replace(/_/g, " ");
  const name = d.lotNumber ?? d.name ?? d.email;
  const thing = <b>{name ?? (r.entityId != null ? `#${r.entityId}` : "")}</b>;
  if (r.entity === "lot" && r.action === "status") {
    if (d.from) return <>{who} changed lot {thing} from {d.from} to <b>{d.to}</b>{d.via ? ` by approving ${d.via}` : ""}</>;
    return <>{who} marked lot {thing} as <b>{d.to}</b></>;
  }
  if (r.entity === "inquiry" && r.action === "update") return <>{who} marked inquiry {thing} as <b>{d.status}</b></>;
  if (r.entity === "user" && r.action === "update") {
    const bits = [d.role && `set the role to ${d.role}`, d.passwordChanged && "reset the password"].filter(Boolean).join(" and ");
    return <>{who} {bits || "updated"} for user {thing}</>;
  }
  const verb = r.action === "create" ? "added" : r.action === "delete" ? "deleted" : r.action === "update" ? "edited" : r.action;
  return <>{who} {verb} {noun} {thing}</>;
}

const ACTIONS: [string, string][] = [["all", "All changes"], ["status", "Status changes"], ["create", "Added"], ["update", "Edited"], ["delete", "Deleted"]];
const ACTION_TAG: Record<string, string> = { status: "Status", create: "Added", update: "Edited", delete: "Deleted" };
const dayKey = (iso: string) => new Date(iso).toDateString();
function dayLabel(iso: string) {
  const d = new Date(iso), t = new Date();
  const y = new Date(); y.setDate(t.getDate() - 1);
  if (d.toDateString() === t.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-PH", { weekday: "long", month: "long", day: "numeric" });
}

export function AdminAudit() {
  const { data: rows, error, reload } = useLoad<AuditRow[]>(() => api("/api/admin/audit"), []);
  const [action, setAction] = useState("all");
  const [who, setWho] = useState("all");
  const [open, setOpen] = useState<Set<number>>(new Set());

  const people = useMemo(() => [...new Set((rows ?? []).map((r) => r.userEmail))].sort(), [rows]);
  const groups = useMemo(() => {
    const list = (rows ?? []).filter((r) => (action === "all" || r.action === action) && (who === "all" || r.userEmail === who));
    const out: { key: string; label: string; items: AuditRow[] }[] = [];
    for (const r of list) {
      const k = dayKey(r.createdAt);
      if (out[out.length - 1]?.key !== k) out.push({ key: k, label: dayLabel(r.createdAt), items: [] });
      out[out.length - 1].items.push(r);
    }
    return out;
  }, [rows, action, who]);

  const head = <PageHead title="Audit log" sub="Changes made by staff, newest first." />;
  if (error && !rows) return <>{head}<ErrorState message={error} onRetry={reload} /></>;
  if (!rows) return <>{head}<SkeletonRows n={8} h={44} /></>;
  if (!rows.length) return <>{head}<EmptyState icon="activity" title="No changes yet" text="Every edit, status change and deletion made by staff is recorded here." /></>;

  const toggle = (id: number) => setOpen((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  return (
    <>
      {head}
      <div className="tools">
        <div className="ftabs" role="radiogroup" aria-label="Filter by type of change">
          {ACTIONS.map(([k, label]) => <button key={k} role="radio" aria-checked={action === k} className={`ftab${action === k ? " on" : ""}`} onClick={() => setAction(k)}>{label}</button>)}
        </div>
        <span className="grow" />
        <label className="select-wrap"><span className="sr-only">Person</span>
          <select className="input" value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="all">Everyone</option>
            {people.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
      </div>
      {groups.length ? groups.map((g) => (
        <section key={g.key} className="day" aria-label={g.label}>
          <h2 className="day-head">{g.label}<span className="num">{g.items.length}</span></h2>
          <ul className="box log">
            {g.items.map((r) => (
              <li key={r.id} className={open.has(r.id) ? "open" : ""}>
                <button className="log-row" aria-expanded={open.has(r.id)} onClick={() => toggle(r.id)}>
                  <Avatar email={r.userEmail} size={30} />
                  <span className="log-text">{describe(r)}</span>
                  <span className={`act-tag act-${r.action}`}>{ACTION_TAG[r.action] ?? r.action}</span>
                  <time className="muted num" dateTime={r.createdAt}>{fmtTime(r.createdAt)}</time>
                  <Icon name="chevron-down" />
                </button>
                {open.has(r.id) && (
                  <pre className="raw">{JSON.stringify({ id: r.id, by: r.userEmail, action: r.action, entity: r.entity, entityId: r.entityId, detail: parse(r.detail), at: r.createdAt }, null, 2)}</pre>
                )}
              </li>
            ))}
          </ul>
        </section>
      )) : <EmptyState icon="filter" title="No changes match" text="Try another type of change or person." action={<button className="btn" onClick={() => { setAction("all"); setWho("all"); }}>Clear filters</button>} />}
    </>
  );
}
