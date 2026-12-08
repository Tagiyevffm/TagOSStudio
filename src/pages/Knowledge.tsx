import { useEffect, useMemo, useState } from 'react';
import {
  BookOpen, Code2, FileText, Link2, Pencil, Plus, Scale, Search, Trash2, X,
} from 'lucide-react';
import { api, ApiError, type Note } from '../lib/api';
import { relativeTime } from '../lib/format';
import { useAppStore } from '../stores/app';
import { Badge, EmptyState, InlineError, PageHeader, Spinner } from '../components/ui';
import { MarkdownView } from '../components/MarkdownView';

const KINDS = [
  { id: 'note', label: 'Notes', icon: FileText },
  { id: 'snippet', label: 'Snippets', icon: Code2 },
  { id: 'decision', label: 'Decisions', icon: Scale },
  { id: 'reference', label: 'References', icon: Link2 },
];

function errorText(error: unknown): string {
  return error instanceof ApiError ? error.message : error instanceof Error ? error.message : 'Knowledge operation failed';
}

export function KnowledgePage() {
  const projects = useAppStore((s) => s.projects);
  const projectId = useAppStore((s) => s.projectId);
  const notify = useAppStore((s) => s.notify);
  const confirm = useAppStore((s) => s.requestConfirm);
  const [notes, setNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('all');
  const [selected, setSelected] = useState<Note | null>(null);
  const [editing, setEditing] = useState<Note | 'new' | null>(null);
  const [formProject, setFormProject] = useState('');
  const [formKind, setFormKind] = useState('note');
  const [formTitle, setFormTitle] = useState('');
  const [formBody, setFormBody] = useState('');
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try { setNotes(await api.listNotes()); setError(null); }
    catch (err) { setError(errorText(err)); }
    finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, []);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return notes.filter((note) => {
      if (kind !== 'all' && note.kind !== kind) return false;
      if (!needle) return true;
      return `${note.title} ${note.content} ${note.projectName}`.toLowerCase().includes(needle);
    });
  }, [notes, query, kind]);

  const openNew = () => {
    setEditing('new');
    setFormProject(projectId ?? projects[0]?.id ?? '');
    setFormKind('note');
    setFormTitle('');
    setFormBody('');
  };

  const openEdit = (note: Note) => {
    setEditing(note);
    setFormProject(note.projectId);
    setFormKind(note.kind);
    setFormTitle(note.title);
    setFormBody(note.content);
  };

  const save = async () => {
    if (!formProject || !formTitle.trim() || !formBody.trim()) return;
    setSaving(true);
    try {
      const saved = editing === 'new'
        ? await api.createNote(formProject, formKind, formTitle.trim(), formBody)
        : await api.updateNote((editing as Note).id, formKind, formTitle.trim(), formBody);
      setNotes(await api.listNotes());
      setSelected(saved);
      setEditing(null);
      notify('success', 'Note saved');
    } catch (err) { notify('error', errorText(err)); }
    finally { setSaving(false); }
  };

  const remove = (note: Note) => confirm({
    title: 'Delete note?',
    message: `“${note.title}” will be permanently removed from the local knowledge base.`,
    confirmLabel: 'Delete note', danger: true,
    action: async () => {
      await api.deleteNote(note.id, true);
      if (selected?.id === note.id) setSelected(null);
      await load();
      notify('success', 'Note deleted');
    },
  });

  const counts = useMemo(() => {
    const map: Record<string, number> = { all: notes.length };
    for (const note of notes) map[note.kind] = (map[note.kind] ?? 0) + 1;
    return map;
  }, [notes]);

  return (
    <div className="page">
      <PageHeader
        eyebrow="Local knowledge"
        title="Knowledge"
        description="Decisions, commands and references captured next to your projects. Full-text search runs over your local SQLite database."
        actions={<button className="btn btn-primary" onClick={openNew} disabled={projects.length === 0}><Plus size={13} /> New note</button>}
      />

      {error && <div className="mb-4"><InlineError message={error} onRetry={() => void load()} /></div>}

      {projects.length === 0 ? (
        <EmptyState icon={BookOpen} title="Add a project first" description="Knowledge entries belong to a project. Add a local repository to start capturing decisions and snippets." action={<button className="btn btn-primary" onClick={() => useAppStore.getState().navigate('projects')}>Open projects</button>} />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="relative w-full max-w-[300px]">
              <Search size={12} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
              <input className="input pl-7" placeholder="Search titles and content…" value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-line bg-surface p-0.5">
              <button className={`rounded-md px-2 py-1 text-[10px] ${kind === 'all' ? 'bg-surface-raised text-ink' : 'text-ink-faint hover:text-ink-muted'}`} onClick={() => setKind('all')}>All <span className="ml-1 text-ink-faint">{counts.all ?? 0}</span></button>
              {KINDS.map((item) => (
                <button key={item.id} className={`flex items-center gap-1 rounded-md px-2 py-1 text-[10px] ${kind === item.id ? 'bg-surface-raised text-ink' : 'text-ink-faint hover:text-ink-muted'}`} onClick={() => setKind(item.id)}>
                  <item.icon size={10} /> {item.label} <span className="text-ink-faint">{counts[item.id] ?? 0}</span>
                </button>
              ))}
            </div>
            <span className="ml-auto text-[10px] text-ink-faint">{visible.length} entries</span>
          </div>

          {loading ? (
            <div className="card flex items-center justify-center gap-2 p-10 text-xs text-ink-muted"><Spinner /> Reading knowledge base…</div>
          ) : notes.length === 0 ? (
            <EmptyState icon={BookOpen} title="Nothing captured yet" description="Write down the first decision or save a useful command. Notes support Markdown." action={<button className="btn btn-primary" onClick={openNew}><Plus size={13} /> Write a note</button>} />
          ) : (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(300px,0.85fr)]">
              <div className="space-y-2">
                {visible.length === 0 ? (
                  <div className="card px-4 py-10 text-center text-[11px] text-ink-faint">No notes match this search.</div>
                ) : visible.map((note) => {
                  const meta = KINDS.find((k) => k.id === note.kind) ?? KINDS[0];
                  const Icon = meta.icon;
                  return (
                    <button key={note.id} className={`card w-full p-3.5 text-left transition-colors hover:border-line-strong ${selected?.id === note.id ? 'border-accent/30 bg-surface-raised/50' : ''}`} onClick={() => setSelected(note)}>
                      <div className="flex items-start gap-2.5">
                        <div className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-md border border-line bg-bg-subtle text-ink-faint"><Icon size={12} /></div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2"><span className="truncate text-[11px] font-medium text-ink">{note.title}</span><span className="ml-auto shrink-0 text-[9px] text-ink-faint">{relativeTime(note.updatedAt)}</span></div>
                          <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-[10px] leading-relaxed text-ink-muted">{note.content}</p>
                          <div className="mt-1.5 flex items-center gap-1.5"><span className="badge">{note.kind}</span><span className="truncate text-[9px] text-ink-faint">{note.projectName}</span></div>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              <aside className="card h-fit overflow-hidden lg:sticky lg:top-2">
                {selected ? (
                  <>
                    <div className="flex items-start justify-between gap-2 border-b border-line px-4 py-3">
                      <div className="min-w-0"><div className="flex items-center gap-1.5"><Badge>{selected.kind}</Badge><span className="truncate text-[9px] text-ink-faint">{selected.projectName}</span></div><h2 className="mt-1 text-sm font-medium text-ink">{selected.title}</h2><p className="mt-0.5 text-[9px] text-ink-faint">Updated {relativeTime(selected.updatedAt)}</p></div>
                      <div className="flex gap-1"><button className="icon-btn h-7 w-7" onClick={() => openEdit(selected)} title="Edit"><Pencil size={11} /></button><button className="icon-btn h-7 w-7" onClick={() => remove(selected)} title="Delete"><Trash2 size={11} /></button></div>
                    </div>
                    <div className="max-h-[58vh] overflow-y-auto p-4"><MarkdownView content={selected.content} /></div>
                  </>
                ) : (
                  <div className="px-4 py-16 text-center"><BookOpen size={20} className="mx-auto text-ink-faint" /><p className="mt-2 text-[10px] leading-relaxed text-ink-faint">Select a note to read it here.<br />Markdown is rendered locally.</p></div>
                )}
              </aside>
            </div>
          )}
        </>
      )}

      {editing && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px] animate-fade-in" onMouseDown={(e) => { if (e.target === e.currentTarget) setEditing(null); }}>
          <div className="flex max-h-[88vh] w-full max-w-[680px] flex-col overflow-hidden rounded-xl border border-line-strong bg-surface shadow-pop animate-slide-up">
            <div className="flex items-center justify-between border-b border-line px-4 py-3"><div><h2 className="text-sm font-semibold">{editing === 'new' ? 'New knowledge entry' : 'Edit note'}</h2><p className="mt-0.5 text-[10px] text-ink-faint">Stored locally in SQLite. Markdown supported.</p></div><button className="icon-btn" onClick={() => setEditing(null)}><X size={15} /></button></div>
            <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-4">
              <div className="grid grid-cols-2 gap-2">
                <div><label className="label">Project</label><select className="input" value={formProject} onChange={(e) => setFormProject(e.target.value)}>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
                <div><label className="label">Kind</label><select className="input" value={formKind} onChange={(e) => setFormKind(e.target.value)}>{KINDS.map((item) => <option key={item.id} value={item.id}>{item.label.slice(0, -1)}</option>)}</select></div>
              </div>
              <div><label className="label">Title</label><input className="input" value={formTitle} onChange={(e) => setFormTitle(e.target.value)} placeholder="What should future-you remember?" maxLength={200} /></div>
              <div><label className="label">Content</label><textarea className="input min-h-[240px] resize-y font-mono text-[11px]" value={formBody} onChange={(e) => setFormBody(e.target.value)} placeholder="## Context&#10;&#10;Details…" /></div>
            </div>
            <div className="flex items-center justify-between border-t border-line px-4 py-3"><span className="text-[9px] text-ink-faint">Ctrl+Enter is not required; save explicitly.</span><div className="flex gap-2"><button className="btn" onClick={() => setEditing(null)}>Cancel</button><button className="btn btn-primary" onClick={() => void save()} disabled={saving || !formTitle.trim() || !formBody.trim() || !formProject}>{saving ? <Spinner /> : <Plus size={12} />} Save note</button></div></div>
          </div>
        </div>
      )}
    </div>
  );
}
