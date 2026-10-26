import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../components/Icon";
import { trapTab } from "../components/Dialogs";
import type { Status } from "../api";

// Small building blocks shared by the admin pages: data loading, menus, drawers, states and badges.

/** Loads data once per dependency change and exposes loading, error and a retry. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const seq = useRef(0);
  const reload = useCallback(async () => {
    const n = ++seq.current;
    setError("");
    try {
      const d = await fn();
      if (n === seq.current) setData(d);
    } catch (e: any) {
      if (n === seq.current) setError(e.message || "Something went wrong");
    }
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setData(null); reload(); }, [reload]);
  return { data, error, reload, setData };
}

export function useMedia(query: string) {
  const [on, setOn] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const fn = () => setOn(mq.matches);
    mq.addEventListener("change", fn);
    return () => mq.removeEventListener("change", fn);
  }, [query]);
  return on;
}

export const STATUSES: Status[] = ["available", "reserved", "sold"];
export const statusLabel = (s: string) => s[0].toUpperCase() + s.slice(1);
const statusIcon: Record<Status, string> = { available: "sparkle", reserved: "clock", sold: "check" };

/** Status as text plus a glyph, so colour is never the only signal. */
export function StatusBadge({ status, size }: { status: Status; size?: "sm" }) {
  return (
    <span className={`st st-${status}${size ? " sm" : ""}`}>
      <span className="st-dot" aria-hidden="true" />
      {statusLabel(status)}
    </span>
  );
}

export function StatusGlyph({ status }: { status: Status }) {
  return <Icon name={statusIcon[status]} />;
}

export interface MenuItem { label: string; icon?: ReactNode; onSelect: () => void; danger?: boolean; checked?: boolean; hint?: string; disabled?: boolean }

/** Button that opens a small popover menu. Arrow keys move, Esc closes and returns focus. */
export function Menu({ label, button, className = "btn icon", items, title, align = "end" }: {
  label: string; button: ReactNode; className?: string; items: (MenuItem | "sep")[]; title?: string; align?: "start" | "end";
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  const close = (focus = true) => { setOpen(false); setPos(null); if (focus) trigger.current?.focus(); };

  useLayoutEffect(() => {
    if (!open || !trigger.current || !menu.current) return;
    const r = trigger.current.getBoundingClientRect();
    const m = menu.current.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    let left = align === "end" ? r.right - m.width : r.left;
    left = Math.max(8, Math.min(left, vw - m.width - 8));
    let top = r.bottom + 6;
    if (top + m.height > vh - 8 && r.top - m.height - 6 > 8) top = r.top - m.height - 6;
    setPos({ top, left });
    const first = menu.current.querySelector<HTMLElement>("[aria-checked='true'], [role^='menuitem']:not(:disabled)");
    first?.focus();
  }, [open, align]);

  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!menu.current?.contains(e.target as Node) && !trigger.current?.contains(e.target as Node)) close(false); };
    const gone = () => close(false);
    document.addEventListener("pointerdown", away);
    window.addEventListener("resize", gone);
    window.addEventListener("scroll", gone, true);
    return () => { document.removeEventListener("pointerdown", away); window.removeEventListener("resize", gone); window.removeEventListener("scroll", gone, true); };
  }, [open]);

  const onKey = (e: React.KeyboardEvent) => {
    const list = Array.from(menu.current?.querySelectorAll<HTMLElement>("[role^='menuitem']:not(:disabled)") ?? []);
    const i = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") { e.preventDefault(); list[(i + 1) % list.length]?.focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); list[(i - 1 + list.length) % list.length]?.focus(); }
    else if (e.key === "Home") { e.preventDefault(); list[0]?.focus(); }
    else if (e.key === "End") { e.preventDefault(); list[list.length - 1]?.focus(); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === "Tab") close(false);
  };

  const hasCheck = items.some((x) => x !== "sep" && x.checked !== undefined);
  return (
    <>
      <button ref={trigger} type="button" className={className} aria-label={label} title={title ?? label} aria-haspopup="menu" aria-expanded={open}
        onClick={(e) => { e.stopPropagation(); open ? close() : setOpen(true); }}
        onKeyDown={(e) => { if (e.key === "ArrowDown" && !open) { e.preventDefault(); setOpen(true); } }}>
        {button}
      </button>
      {open && createPortal(
        <div className="adm-layer ax">
          <div ref={menu} className="menu" role="menu" aria-label={label} onKeyDown={onKey} onClick={(e) => e.stopPropagation()}
            style={pos ? { top: pos.top, left: pos.left } : { top: -9999, left: -9999 }}>
            {items.map((it, i) => it === "sep" ? <div key={i} className="menu-sep" role="separator" /> : (
              <button key={i} type="button" role={it.checked !== undefined ? "menuitemradio" : "menuitem"} aria-checked={it.checked} disabled={it.disabled}
                className={`menu-item${it.danger ? " danger" : ""}`} onClick={() => { close(); it.onSelect(); }}>
                {hasCheck && <span className="menu-check">{it.checked && <Icon name="check" />}</span>}
                {it.icon}
                <span className="menu-label">{it.label}</span>
                {it.hint && <span className="menu-hint">{it.hint}</span>}
              </button>
            ))}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

/** Status chip that opens a menu to change the status in one more click. */
export function StatusMenu({ status, onChange, label }: { status: Status; onChange: (s: Status) => void; label: string }) {
  return (
    <Menu label={label} title={label} className={`st st-${status} st-btn`} align="start"
      button={<><span className="st-dot" aria-hidden="true" />{statusLabel(status)}<Icon name="chevron-down" /></>}
      items={STATUSES.map((s) => ({ label: statusLabel(s), checked: s === status, icon: <span className={`st-dot st-${s}`} aria-hidden="true" />, onSelect: () => s !== status && onChange(s) }))} />
  );
}

/** Side panel on desktop, full-height sheet on phones. Traps focus, locks page scroll, Esc closes. */
export function Drawer({ title, sub, onClose, children, footer, labelId = "drawer-title", wide }: {
  title: ReactNode; sub?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; labelId?: string; wide?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const first = panel.current?.querySelector<HTMLElement>("[data-autofocus]") ?? panel.current?.querySelector<HTMLElement>("h2");
    first?.focus();
    return () => { document.body.style.overflow = prev; back?.focus?.(); };
  }, []);
  return createPortal(
    <div className="adm-layer ax">
      <div className="sheet-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()} />
      <div ref={panel} className={`sheet${wide ? " wide" : ""}`} role="dialog" aria-modal="true" aria-labelledby={labelId}
        onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); onClose(); } trapTab(e, panel.current); }}>
        <header className="sheet-head">
          <div className="sheet-titles">
            <h2 id={labelId} tabIndex={-1}>{title}</h2>
            {sub && <p>{sub}</p>}
          </div>
          <button type="button" className="btn icon" aria-label="Close" onClick={onClose}><Icon name="x" /></button>
        </header>
        <div className="sheet-body">{children}</div>
        {footer && <footer className="sheet-foot">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

export function Skeleton({ h = 16, w = "100%", r }: { h?: number | string; w?: number | string; r?: number }) {
  return <span className="skel" style={{ height: h, width: w, borderRadius: r }} aria-hidden="true" />;
}

export function SkeletonRows({ n = 6, h = 52 }: { n?: number; h?: number }) {
  return (
    <div className="skel-rows" aria-busy="true" aria-label="Loading">
      {Array.from({ length: n }, (_, i) => <Skeleton key={i} h={h} r={8} />)}
    </div>
  );
}

export function EmptyState({ icon, title, text, action }: { icon: string; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="state">
      <span className="state-ico" aria-hidden="true"><Icon name={icon} size={22} /></span>
      <h3>{title}</h3>
      {text && <p>{text}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="state error" role="alert">
      <span className="state-ico" aria-hidden="true"><Icon name="alert" size={22} /></span>
      <h3>Could not load this page</h3>
      <p>{message}</p>
      <button className="btn" onClick={onRetry}><Icon name="refresh" />Try again</button>
    </div>
  );
}

const HUES = [172, 200, 32, 262, 340, 120];
export function initials(email: string) {
  const parts = email.split("@")[0].split(/[._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : parts[0]?.[1] ?? "")).toUpperCase();
}
export function Avatar({ email, size = 32 }: { email: string; size?: number }) {
  let h = 0;
  for (const c of email) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.38, ["--h" as string]: HUES[h % HUES.length] }} aria-hidden="true">{initials(email)}</span>;
}
/** "ramon.dela.cruz@x.ph" reads better as "Ramon Dela Cruz" in sentences. */
export function personName(email: string) {
  return email.split("@")[0].split(/[._-]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
}

export function timeAgo(iso: string) {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}
export const fmtDateTime = (iso: string) => new Date(iso).toLocaleString("en-PH", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });
export const fmtNum = (n: number, d = 0) => n.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d });
/** ₱2.4M style for headline numbers; exact figures stay in tables. */
export function compactPrice(n: number) {
  if (n >= 1e9) return `₱${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `₱${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)}M`;
  if (n >= 1e3) return `₱${Math.round(n / 1e3)}K`;
  return `₱${Math.round(n)}`;
}

/** Page heading row used by every section: title, one line of help, and the main action. */
export function PageHead({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

/** Text that turns into an input when clicked. Enter saves, Esc cancels. */
export function InlineEdit({ value, onSave, label, className }: { value: string; onSave: (v: string) => void; label: string; className?: string }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (editing) ref.current?.select(); }, [editing]);
  if (!editing) return (
    <button type="button" className={`inline-edit ${className ?? ""}`} onClick={() => { setV(value); setEditing(true); }} title={`Rename ${label}`} aria-label={`${value}. Click to rename ${label}`}>
      <span>{value}</span><Icon name="edit" />
    </button>
  );
  const done = (save: boolean) => { setEditing(false); if (save && v.trim() && v.trim() !== value) onSave(v.trim()); };
  return (
    <input ref={ref} className={`input inline-input ${className ?? ""}`} aria-label={`New name for ${label}`} value={v} onChange={(e) => setV(e.target.value)}
      onBlur={() => done(true)} onKeyDown={(e) => { if (e.key === "Enter") done(true); if (e.key === "Escape") { e.stopPropagation(); done(false); } }} />
  );
}
