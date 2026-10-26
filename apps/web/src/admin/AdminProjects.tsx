import { confirmDialog, promptDialog, toast } from "../components/Dialogs";
import { Icon } from "../components/Icon";
import { api, fetchProjects, fetchProject, type Project } from "../api";
import { EmptyState, ErrorState, InlineEdit, Menu, PageHead, Skeleton, fmtNum, useLoad } from "./ui";

export function AdminProjects({ onChanged, go }: { onChanged: () => void; go: (projectId: number) => void }) {
  const { data: projects, error, reload } = useLoad<Project[]>(async () => {
    const list = await fetchProjects();
    return Promise.all(list.map((p) => fetchProject(p.id)));
  }, []);

  const act = async (fn: () => Promise<unknown>, done?: string) => {
    try { await fn(); await reload(); onChanged(); if (done) toast(done); } catch (e: any) { toast(e.message, "error"); }
  };
  const create = async () => {
    const name = await promptDialog({ title: "New project", label: "Project name", message: "One project is one subdivision. You can add blocks and lots after.", confirmLabel: "Create project" });
    if (name) act(() => api("/api/admin/projects", { method: "POST", json: { name } }), `${name} created`);
  };
  const addBlock = async (p: Project) => {
    const next = `Block ${String.fromCharCode(65 + p.blocks.length)}`;
    const name = await promptDialog({ title: `Add a block to ${p.name}`, label: "Block name", defaultValue: next, confirmLabel: "Add block" });
    if (name) act(() => api("/api/admin/blocks", { method: "POST", json: { name, projectId: p.id } }), `${name} added`);
  };
  const editDescription = async (p: Project) => {
    const description = await promptDialog({ title: `Description for ${p.name}`, label: "Shown to buyers on the site map", defaultValue: p.description ?? "", minLength: 0, confirmLabel: "Save description" });
    if (description !== null) act(() => api(`/api/admin/projects/${p.id}`, { method: "PUT", json: { name: p.name, description } }), "Description saved");
  };

  const head = <PageHead title="Projects" sub="Each project is one subdivision. Blocks group its lots." actions={<button className="btn primary" onClick={create}><Icon name="plus" />New project</button>} />;
  if (error && !projects) return <>{head}<ErrorState message={error} onRetry={reload} /></>;
  if (!projects) return <>{head}<div className="proj-grid">{[0, 1].map((i) => <div key={i} className="box pad-card"><Skeleton h={24} w="50%" /><Skeleton h={14} /><Skeleton h={60} r={8} /></div>)}</div></>;
  if (!projects.length) return <>{head}<EmptyState icon="folder" title="No projects yet" text="Create your first subdivision to start adding blocks and lots." action={<button className="btn primary" onClick={create}><Icon name="plus" />Create a project</button>} /></>;

  return (
    <>
      {head}
      <div className="proj-grid">
        {projects.map((p) => {
          const lots = p.blocks.flatMap((b) => b.lots);
          const n = (s: string) => lots.filter((l) => l.status === s).length;
          return (
            <article key={p.id} className="box proj">
              <div className="proj-band" aria-hidden="true" />
              <header className="proj-head">
                <InlineEdit value={p.name} label="project" className="proj-name" onSave={(name) => act(() => api(`/api/admin/projects/${p.id}`, { method: "PUT", json: { name, description: p.description } }), "Project renamed")} />
                <Menu label={`Actions for ${p.name}`} button={<Icon name="more" />} items={[
                  { label: "Open its lots", icon: <Icon name="lots" />, onSelect: () => go(p.id) },
                  { label: "Edit description", icon: <Icon name="edit" />, onSelect: () => editDescription(p) },
                  "sep",
                  { label: "Delete project", icon: <Icon name="trash" />, danger: true, onSelect: async () => (await confirmDialog({ title: `Delete ${p.name}?`, message: `All ${p.blocks.length} blocks, ${lots.length} lots, roads and inquiries in it are deleted. This cannot be undone.`, confirmLabel: "Delete project", danger: true })) && act(() => api(`/api/admin/projects/${p.id}`, { method: "DELETE" }), `${p.name} deleted`) },
                ]} />
              </header>
              <p className="proj-desc">{p.description || <button className="linkbtn" onClick={() => editDescription(p)}>Add a description for buyers</button>}</p>
              <dl className="proj-stats">
                <div><dt>Lots</dt><dd className="num">{lots.length}</dd></div>
                <div><dt>For sale</dt><dd className="num">{n("available")}</dd></div>
                <div><dt>Reserved</dt><dd className="num">{n("reserved")}</dd></div>
                <div><dt>Sold</dt><dd className="num">{n("sold")}</dd></div>
              </dl>
              <div className="proj-blocks">
                <span className="label">Blocks</span>
                <ul className="block-chips">
                  {p.blocks.map((b) => (
                    <li key={b.id} className="block-chip">
                      <InlineEdit value={b.name} label="block" onSave={(name) => act(() => api(`/api/admin/blocks/${b.id}`, { method: "PUT", json: { name } }), "Block renamed")} />
                      <span className="num muted">{b.lots.length} {b.lots.length === 1 ? "lot" : "lots"}</span>
                      <button className="btn icon sm" aria-label={`Delete ${b.name}`} title={`Delete ${b.name}`}
                        onClick={async () => (await confirmDialog({ title: `Delete ${b.name}?`, message: b.lots.length ? `Its ${b.lots.length} lots are deleted too. This cannot be undone.` : "This cannot be undone.", confirmLabel: "Delete block", danger: true })) && act(() => api(`/api/admin/blocks/${b.id}`, { method: "DELETE" }), `${b.name} deleted`)}>
                        <Icon name="trash" />
                      </button>
                    </li>
                  ))}
                  <li><button className="btn ghost sm add-chip" onClick={() => addBlock(p)}><Icon name="plus" />Add block</button></li>
                </ul>
              </div>
              <footer className="proj-foot">
                <span className="muted num">{fmtNum(lots.reduce((t, l) => t + l.areaSqm, 0))} sqm of lots</span>
                <button className="btn sm" onClick={() => go(p.id)}>Open lots<Icon name="chevron" /></button>
              </footer>
            </article>
          );
        })}
      </div>
    </>
  );
}
