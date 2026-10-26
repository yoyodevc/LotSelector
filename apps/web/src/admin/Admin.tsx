import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Icon, Wordmark } from "../components/Icon";
import { trapTab } from "../components/Dialogs";
import { api, fetchProject, fetchProjects, type InquiryRow, type ProjectSummary } from "../api";
import { AdminLots } from "./AdminLots";
import { AdminModels } from "./AdminModels";
import { AdminDashboard } from "./AdminDashboard";
import { AdminInquiries } from "./AdminInquiries";
import { AdminProjects } from "./AdminProjects";
import { AdminUsers } from "./AdminUsers";
import { AdminAudit } from "./AdminAudit";
import { Avatar, Drawer, Menu, StatusBadge, useMedia } from "./ui";
import "./admin.css";

export interface Me { id: number; email: string; role: "admin" | "staff" }
export type Tab = "dashboard" | "lots" | "inquiries" | "models" | "projects" | "users" | "audit";
export type Go = (t: Tab, param?: number | null) => void;

const TABS: Tab[] = ["dashboard", "lots", "inquiries", "models", "projects", "users", "audit"];
const titles: Record<Tab, string> = { dashboard: "Dashboard", lots: "Lots", inquiries: "Inquiries", models: "House models", projects: "Projects", users: "Users", audit: "Audit log" };
const icons: Record<Tab, string> = { dashboard: "dashboard", lots: "lots", inquiries: "inbox", models: "home", projects: "folder", users: "users", audit: "log" };
const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

// "#lots/12" opens lot 12, "#inquiries/5" opens inquiry 5; the hash keeps your place across refreshes
function readHash(): { tab: Tab; param: number | null } {
  const [t, p] = window.location.hash.slice(1).split("/");
  return { tab: TABS.includes(t as Tab) ? (t as Tab) : "dashboard", param: p && Number.isFinite(Number(p)) ? Number(p) : null };
}

export function Admin() {
  const [user, setUser] = useState<Me | null | undefined>(undefined);
  const [route, setRoute] = useState(readHash);
  const { tab, param } = route;
  const go: Go = useCallback((t, p = null) => {
    const hash = p != null ? `#${t}/${p}` : `#${t}`;
    if (window.location.hash !== hash) window.history.pushState(null, "", hash);
    setRoute((cur) => (cur.tab === t && cur.param === p ? cur : { tab: t, param: p }));
    if (t !== tab) window.scrollTo({ top: 0 });
  }, [tab]);
  // the open item lives in the hash too, but closing a drawer should not add a history step
  const setParam = useCallback((p: number | null) => {
    window.history.replaceState(null, "", p != null ? `#${tab}/${p}` : `#${tab}`);
    setRoute({ tab, param: p });
  }, [tab]);
  useEffect(() => { const on = () => setRoute(readHash()); window.addEventListener("popstate", on); return () => window.removeEventListener("popstate", on); }, []);

  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [projectId, setProjectIdState] = useState<number | null>(() => Number(store.get("adm.project")) || null);
  const setProjectId = (id: number) => { setProjectIdState(id); store.set("adm.project", String(id)); };
  const [newCount, setNewCount] = useState(0);
  const [collapsed, setCollapsed] = useState(() => store.get("adm.collapsed") === "1");
  const [palette, setPalette] = useState(false);
  const [more, setMore] = useState(false);
  const phone = useMedia("(max-width: 767px)");
  const tablet = useMedia("(max-width: 1099px)");
  const stacked = useMedia("(max-width: 1023px)"); // inbox shows list and message as separate screens

  const loadProjects = useCallback(async () => {
    const list = await fetchProjects();
    setProjects(list);
    setProjectIdState((cur) => (cur != null && list.some((p) => p.id === cur) ? cur : list[0]?.id ?? null));
  }, []);
  const loadCounts = useCallback(() => { api<InquiryRow[]>("/api/inquiries?status=new").then((r) => setNewCount(r.length)).catch(() => {}); }, []);

  useEffect(() => { api<Me>("/api/auth/me").then(setUser).catch(() => setUser(null)); }, []);
  useEffect(() => { if (user) { loadProjects().catch(() => {}); loadCounts(); } }, [user, loadProjects, loadCounts]);

  // Ctrl+K or Cmd+K opens search anywhere; "/" focuses the page's own search box when it has one
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest("input, textarea, select, [contenteditable]");
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette(true); }
      else if (e.key === "/" && !typing && !document.querySelector(".sheet, .dlg")) {
        e.preventDefault();
        const own = document.querySelector<HTMLInputElement>("[data-page-search]");
        own ? own.focus() : setPalette(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // a lot link can point into another project: find it and switch
  const findLot = useCallback(async (lotId: number) => {
    for (const p of projects) {
      if (p.id === projectId) continue;
      const full = await fetchProject(p.id).catch(() => null);
      if (full?.blocks.some((b) => b.lots.some((l) => l.id === lotId))) { setProjectId(p.id); return; }
    }
    setParam(null);
  }, [projects, projectId, setParam]);

  if (user === undefined) return <div className="adm ax adm-boot" aria-busy="true"><span className="boot-mark"><Wordmark name="Lot Selector" /></span></div>;
  if (!user) return <Login onLogin={setUser} />;

  const isAdmin = user.role === "admin";
  const allowed = isAdmin ? TABS : TABS.filter((t) => !["projects", "users", "audit"].includes(t));
  const current = allowed.includes(tab) ? tab : "dashboard";
  document.title = `${titles[current]} · Lot Selector admin`;
  const groups: { label: string; tabs: Tab[] }[] = [
    { label: "Sales", tabs: ["dashboard", "lots", "inquiries"] },
    { label: "Catalogue", tabs: ["models"] },
    ...(isAdmin ? [{ label: "Administration", tabs: ["projects", "users", "audit"] as Tab[] }] : []),
  ];
  const project = projects.find((p) => p.id === projectId);
  const showProject = projects.length > 0 && (current === "dashboard" || current === "lots");
  const narrow = collapsed || tablet;
  const logout = () => api("/api/auth/logout", { method: "POST" }).then(() => setUser(null));
  const badge = (t: Tab) => (t === "inquiries" && newCount > 0 ? <span className="nav-badge" aria-label={`${newCount} new`}>{newCount}</span> : null);

  const projectMenu = (cls: string) => (
    <Menu label="Switch project" className={cls} align="start"
      button={<><Icon name="folder" /><span className="pm-name">{project?.name ?? "Choose a project"}</span><Icon name="chevron-down" /></>}
      items={projects.map((p) => ({ label: p.name, checked: p.id === projectId, onSelect: () => { setProjectId(p.id); if (current === "lots") setParam(null); } }))} />
  );

  const userMenu = (
    <Menu label="Account" className="btn icon avatar-btn" button={<Avatar email={user.email} size={30} />}
      items={[
        { label: user.email, disabled: true, onSelect: () => {}, hint: user.role === "admin" ? "Admin" : "Staff" },
        "sep",
        { label: "View site map", icon: <Icon name="map" />, onSelect: () => { window.location.href = "/map"; } },
        { label: "Log out", icon: <Icon name="logout" />, onSelect: logout },
      ]} />
  );

  return (
    <div className={`adm ax${narrow ? " is-narrow" : ""}`}>
      <a href="#main" className="skip" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }}>Skip to content</a>
      {!phone && (
        <aside className="side" aria-label="Main">
          <div className="side-top">
            <span className="side-brand"><Wordmark name="Lot Selector" /></span>
            {!tablet && (
              <button className="btn icon side-toggle" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                onClick={() => { setCollapsed(!collapsed); store.set("adm.collapsed", collapsed ? "0" : "1"); }}>
                <Icon name={collapsed ? "expand" : "collapse"} />
              </button>
            )}
          </div>
          <nav className="side-nav" aria-label="Admin sections">
            {groups.map((g) => (
              <div className="side-group" key={g.label}>
                <span className="side-label">{g.label}</span>
                {g.tabs.map((k) => (
                  <a key={k} href={`#${k}`} className={current === k ? "side-link on" : "side-link"} aria-current={current === k ? "page" : undefined} title={narrow ? titles[k] : undefined}
                    onClick={(e) => { e.preventDefault(); go(k); }}>
                    <Icon name={icons[k]} /><span className="side-text">{titles[k]}</span>{badge(k)}
                  </a>
                ))}
              </div>
            ))}
          </nav>
          <div className="side-foot">
            <Link to="/map" className="side-link" title={narrow ? "View site map" : undefined}><Icon name="map" /><span className="side-text">View site map</span><Icon name="external" /></Link>
            <div className="side-who">
              <Avatar email={user.email} size={32} />
              <span className="side-text who-text"><b>{user.email}</b><small>{user.role === "admin" ? "Administrator" : "Sales staff"}</small></span>
              <button className="btn icon side-out" title="Log out" aria-label="Log out" onClick={logout}><Icon name="logout" /></button>
            </div>
          </div>
        </aside>
      )}

      <div className="main-col">
        <header className="topbar">
          {phone ? (
            <span className="top-brand"><Wordmark name="Lot Selector" /></span>
          ) : (
            <nav className="crumbs" aria-label="Breadcrumb">
              <span className="crumb-root">Sales office</span>
              <Icon name="chevron" />
              {showProject ? <>{projectMenu("crumb-proj")}<Icon name="chevron" /></> : null}
              <span className="crumb-here" aria-current="page">{titles[current]}</span>
            </nav>
          )}
          <span className="grow" />
          <button className="searchbtn" onClick={() => setPalette(true)} aria-label="Search lots and pages" aria-keyshortcuts="Control+K">
            <Icon name="search" /><span className="sb-text">Search lots and pages</span><kbd>Ctrl K</kbd>
          </button>
          {userMenu}
        </header>
        {phone && showProject && <div className="phone-proj">{projectMenu("btn proj-btn")}</div>}

        <main id="main" tabIndex={-1} className="page">
          {current === "dashboard" && <AdminDashboard projectId={projectId} go={go} isAdmin={isAdmin} />}
          {current === "lots" && projectId != null && <AdminLots key={projectId} projectId={projectId} isAdmin={isAdmin} openId={param} setOpenId={setParam} onMissing={findLot} />}
          {current === "lots" && projectId == null && projects.length === 0 && <p className="state-line">No projects yet. {isAdmin ? "Create one under Projects first." : "Ask an admin to add a project."}</p>}
          {current === "inquiries" && <AdminInquiries openId={param} setOpenId={setParam} go={go} onChanged={loadCounts} phone={stacked} />}
          {current === "models" && <AdminModels isAdmin={isAdmin} />}
          {current === "projects" && <AdminProjects onChanged={loadProjects} go={(id) => { setProjectId(id); go("lots"); }} />}
          {current === "users" && <AdminUsers me={user} />}
          {current === "audit" && <AdminAudit />}
        </main>
      </div>

      {phone && (
        <nav className="tabbar" aria-label="Admin sections">
          {(["dashboard", "lots", "inquiries", "models"] as Tab[]).map((k) => (
            <a key={k} href={`#${k}`} className={current === k ? "tab on" : "tab"} aria-current={current === k ? "page" : undefined} onClick={(e) => { e.preventDefault(); go(k); }}>
              <span className="tab-ico"><Icon name={icons[k]} />{badge(k)}</span>
              <span>{k === "models" ? "Models" : titles[k]}</span>
            </a>
          ))}
          <button className={["projects", "users", "audit"].includes(current) ? "tab on" : "tab"} onClick={() => setMore(true)} aria-haspopup="dialog">
            <span className="tab-ico"><Icon name="menu" /></span><span>More</span>
          </button>
        </nav>
      )}
      {more && (
        <Drawer title="More" onClose={() => setMore(false)} labelId="more-title">
          <div className="more-list">
            {isAdmin && (["projects", "users", "audit"] as Tab[]).map((k) => (
              <button key={k} className={`more-item${current === k ? " on" : ""}`} onClick={() => { setMore(false); go(k); }}><Icon name={icons[k]} />{titles[k]}<Icon name="chevron" /></button>
            ))}
            <Link to="/map" className="more-item"><Icon name="map" />View site map<Icon name="external" /></Link>
            <div className="more-who"><Avatar email={user.email} size={36} /><span className="who-text"><b>{user.email}</b><small>{user.role === "admin" ? "Administrator" : "Sales staff"}</small></span></div>
            <button className="btn block" onClick={logout}><Icon name="logout" />Log out</button>
          </div>
        </Drawer>
      )}
      {palette && <Palette onClose={() => setPalette(false)} projectId={projectId} tabs={allowed} go={go} />}
    </div>
  );
}

/** Ctrl+K search: jump to a lot by number or to any section. */
function Palette({ onClose, projectId, tabs, go }: { onClose: () => void; projectId: number | null; tabs: Tab[]; go: Go }) {
  const [q, setQ] = useState("");
  const [lots, setLots] = useState<{ id: number; label: string; block: string; status: any; price: number }[]>([]);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    input.current?.focus();
    if (projectId) fetchProject(projectId).then((p) => setLots(p.blocks.flatMap((b) => b.lots.map((l) => ({ id: l.id, label: l.lotNumber, block: b.name, status: l.status, price: l.price }))))).catch(() => {});
    return () => back?.focus?.();
  }, [projectId]);

  const term = q.trim().toLowerCase();
  const results = useMemo(() => {
    const pages = tabs.filter((t) => !term || titles[t].toLowerCase().includes(term)).map((t) => ({ key: `p${t}`, kind: "page" as const, t }));
    const found = term ? lots.filter((l) => `${l.block} ${l.label}`.toLowerCase().includes(term) || l.label.toLowerCase().replace(/[^a-z0-9]/g, "").includes(term.replace(/[^a-z0-9]/g, ""))).slice(0, 8) : [];
    return [...found.map((l) => ({ key: `l${l.id}`, kind: "lot" as const, l })), ...pages];
  }, [term, lots, tabs]);
  useEffect(() => setActive(0), [term]);

  const pick = (i: number) => {
    const r = results[i];
    if (!r) return;
    onClose();
    if (r.kind === "lot") go("lots", r.l.id); else go(r.t);
  };
  return (
    <div className="adm-layer ax">
      <div className="dlg-backdrop top" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <div ref={box} className="palette" role="dialog" aria-modal="true" aria-label="Search"
          onKeyDown={(e) => {
            if (e.key === "Escape") { e.preventDefault(); onClose(); }
            else if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
            else if (e.key === "Enter") { e.preventDefault(); pick(active); }
            trapTab(e, box.current);
          }}>
          <div className="pal-input">
            <Icon name="search" />
            <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type a lot number, like A-3, or a page" aria-label="Search"
              role="combobox" aria-expanded="true" aria-controls="pal-list" aria-activedescendant={results[active] ? `pal-${results[active].key}` : undefined} />
            <kbd>Esc</kbd>
          </div>
          <ul id="pal-list" className="pal-list" role="listbox" aria-label="Results">
            {results.map((r, i) => (
              <li key={r.key} id={`pal-${r.key}`} role="option" aria-selected={i === active} className={i === active ? "on" : ""} onMouseEnter={() => setActive(i)} onClick={() => pick(i)}>
                {r.kind === "lot" ? (
                  <><Icon name="lots" /><span className="pal-main"><b className="mono">Lot {r.l.label}</b><small>{r.l.block}</small></span><StatusBadge status={r.l.status} size="sm" /></>
                ) : (
                  <><Icon name={icons[r.t]} /><span className="pal-main"><b>{titles[r.t]}</b><small>Go to page</small></span><Icon name="chevron" /></>
                )}
              </li>
            ))}
            {!results.length && <li className="pal-empty" role="option" aria-selected="false">Nothing matches “{q}”. Lot numbers look like A-3 or B-12.</li>}
          </ul>
        </div>
      </div>
    </div>
  );
}

function Login({ onLogin }: { onLogin: (u: Me) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  document.title = "Sign in · Lot Selector admin";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      onLogin(await api("/api/auth/login", { method: "POST", json: { email, password } }));
    } catch (err: any) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="adm ax login-page">
      <section className="login-side">
        <form className="login-form" onSubmit={submit} noValidate={false}>
          <span className="login-mark"><Wordmark name="Lot Selector" /></span>
          <div>
            <h2>Sign in</h2>
            <p className="login-sub">Use your staff account to continue.</p>
          </div>
          {error && <p className="banner error" role="alert"><Icon name="alert" />{error}</p>}
          <div className="field">
            <label htmlFor="login-email">Email</label>
            <input id="login-email" className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" autoComplete="username" inputMode="email" required autoFocus aria-invalid={!!error || undefined} />
          </div>
          <div className="field">
            <label htmlFor="login-pass">Password</label>
            <div className="input-wrap">
              <input id="login-pass" className="input" type={show ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required aria-invalid={!!error || undefined} />
              <button type="button" className="input-btn" aria-label={show ? "Hide password" : "Show password"} aria-pressed={show} onClick={() => setShow(!show)}><Icon name={show ? "eye-off" : "eye"} /></button>
            </div>
          </div>
          <button className="btn primary lg block" disabled={busy}>{busy ? <><span className="spin" aria-hidden="true" />Signing in</> : "Sign in"}</button>
          <Link to="/" className="login-back">Back to home page</Link>
        </form>
      </section>
    </div>
  );
}
