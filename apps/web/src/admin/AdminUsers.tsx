import { useMemo, useState } from "react";
import { confirmDialog, promptDialog, toast } from "../components/Dialogs";
import { Icon } from "../components/Icon";
import { api } from "../api";
import type { Me } from "./Admin";
import type { AuditRow } from "./AdminAudit";
import { Avatar, Drawer, EmptyState, ErrorState, Menu, PageHead, SkeletonRows, timeAgo, useLoad } from "./ui";

const roleText = { admin: "Can do everything, including users, projects and deleting lots.", staff: "Can edit lots and statuses, manage models and handle inquiries." };

export function AdminUsers({ me }: { me: Me }) {
  const { data: users, error, reload } = useLoad<Me[]>(() => api("/api/admin/users"), []);
  // the audit log is the only record of when someone last did something
  const { data: audit } = useLoad<AuditRow[]>(() => api<AuditRow[]>("/api/admin/audit").catch(() => []), [users]);
  const [adding, setAdding] = useState(false);
  const last = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of audit ?? []) if (!m.has(a.userEmail)) m.set(a.userEmail, a.createdAt);
    return m;
  }, [audit]);

  const act = async (fn: () => Promise<unknown>, done?: string) => {
    try { await fn(); await reload(); if (done) toast(done); } catch (e: any) { toast(e.message, "error"); }
  };
  const resetPassword = async (u: Me) => {
    const password = await promptDialog({ title: `New password for ${u.email}`, label: "New password", type: "password", minLength: 8, confirmLabel: "Set password", message: "Tell them the new password in person or by phone. They can sign in with it right away." });
    if (password) act(() => api(`/api/admin/users/${u.id}`, { method: "PUT", json: { password } }), "Password changed");
  };

  const head = <PageHead title="Users" sub="People who can sign in to the sales office." actions={<button className="btn primary" onClick={() => setAdding(true)}><Icon name="plus" />Add user</button>} />;
  if (error && !users) return <>{head}<ErrorState message={error} onRetry={reload} /></>;
  if (!users) return <>{head}<SkeletonRows n={4} h={64} /></>;

  const sorted = [...users].sort((a, b) => (a.id === me.id ? -1 : b.id === me.id ? 1 : a.role.localeCompare(b.role) || a.email.localeCompare(b.email)));
  return (
    <>
      {head}
      <div className="roles">
        <div className="role-card"><span className="role role-admin"><Icon name="shield" />Admin</span><p>{roleText.admin}</p><b className="num">{users.filter((u) => u.role === "admin").length}</b></div>
        <div className="role-card"><span className="role role-staff"><Icon name="user" />Staff</span><p>{roleText.staff}</p><b className="num">{users.filter((u) => u.role === "staff").length}</b></div>
      </div>
      {users.length ? (
        <ul className="box people">
          {sorted.map((u) => (
            <li key={u.id} className="person">
              <Avatar email={u.email} size={40} />
              <span className="person-main">
                <b className="ellipsis">{u.email}</b>
                <small>{last.has(u.email) ? `Last change ${timeAgo(last.get(u.email)!)}` : "No changes recorded yet"}</small>
              </span>
              <span className="person-tags">
                {u.id === me.id && <span className="you">You</span>}
                <span className={`role role-${u.role}`}><Icon name={u.role === "admin" ? "shield" : "user"} />{u.role === "admin" ? "Admin" : "Staff"}</span>
              </span>
              <Menu label={`Actions for ${u.email}`} button={<Icon name="more" />} items={[
                ...(u.id === me.id ? [] : [{ label: u.role === "admin" ? "Change to staff" : "Make admin", icon: <Icon name={u.role === "admin" ? "user" : "shield"} />, onSelect: () => act(() => api(`/api/admin/users/${u.id}`, { method: "PUT", json: { role: u.role === "admin" ? "staff" : "admin" } }), `${u.email} is now ${u.role === "admin" ? "staff" : "an admin"}`) }]),
                { label: "Reset password", icon: <Icon name="key" />, onSelect: () => resetPassword(u) },
                ...(u.id === me.id ? [] : ["sep" as const, { label: "Remove user", icon: <Icon name="trash" />, danger: true, onSelect: async () => (await confirmDialog({ title: `Remove ${u.email}?`, message: "They lose access to the sales office right away.", confirmLabel: "Remove user", danger: true })) && act(() => api(`/api/admin/users/${u.id}`, { method: "DELETE" }), "User removed") }]),
              ]} />
            </li>
          ))}
        </ul>
      ) : <EmptyState icon="users" title="No users" />}
      {adding && <AddUser onClose={() => setAdding(false)} onAdded={() => { setAdding(false); reload(); }} />}
    </>
  );
}

function AddUser({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const [f, setF] = useState({ email: "", password: "", role: "staff" as "staff" | "admin" });
  const [show, setShow] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const emailErr = tried && !/^\S+@\S+\.\S+$/.test(f.email) ? "Enter a full email address, like name@company.com." : "";
  const passErr = tried && f.password.length < 8 ? `Use at least 8 characters${f.password ? `, ${8 - f.password.length} more to go` : ""}.` : "";

  const close = async () => {
    if ((f.email || f.password) && !(await confirmDialog({ title: "Discard this new user?", confirmLabel: "Discard", danger: true }))) return;
    onClose();
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!/^\S+@\S+\.\S+$/.test(f.email) || f.password.length < 8) return;
    setBusy(true);
    setErr("");
    try {
      await api("/api/admin/users", { method: "POST", json: f });
      toast(`${f.email} can now sign in`);
      onAdded();
    } catch (e: any) { setErr(e.message); setBusy(false); }
  };
  return (
    <Drawer title="Add user" sub="They sign in at this same page with the email and password you set." onClose={close} labelId="add-user-title"
      footer={<><span className="grow" /><button type="button" className="btn hide-phone" onClick={close}>Cancel</button><button form="user-form" className="btn primary" disabled={busy}>{busy ? <><span className="spin" />Adding</> : "Add user"}</button></>}>
      <form id="user-form" className="form" noValidate onSubmit={submit}>
        {err && <p className="banner error" role="alert"><Icon name="alert" />{err}</p>}
        <div className="field">
          <label htmlFor="u-email">Email</label>
          <input id="u-email" className="input" type="email" inputMode="email" autoComplete="off" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} data-autofocus aria-invalid={!!emailErr} placeholder="name@company.com" />
          {emailErr && <span className="ferr">{emailErr}</span>}
        </div>
        <div className="field">
          <label htmlFor="u-pass">Password</label>
          <div className="input-wrap">
            <input id="u-pass" className="input" type={show ? "text" : "password"} autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} aria-invalid={!!passErr} aria-describedby="u-pass-hint" />
            <button type="button" className="input-btn" aria-label={show ? "Hide password" : "Show password"} aria-pressed={show} onClick={() => setShow(!show)}><Icon name={show ? "eye-off" : "eye"} /></button>
          </div>
          <span id="u-pass-hint" className={passErr ? "ferr" : "hint"}>{passErr || "At least 8 characters. Share it with them in person."}</span>
        </div>
        <fieldset className="field">
          <legend className="flabel">Role</legend>
          <div className="role-pick">
            {(["staff", "admin"] as const).map((r) => (
              <label key={r} className={`rp${f.role === r ? " on" : ""}`}>
                <input type="radio" name="role" value={r} checked={f.role === r} onChange={() => setF({ ...f, role: r })} />
                <span className={`role role-${r}`}><Icon name={r === "admin" ? "shield" : "user"} />{r === "admin" ? "Admin" : "Staff"}</span>
                <small>{roleText[r]}</small>
              </label>
            ))}
          </div>
        </fieldset>
      </form>
    </Drawer>
  );
}
