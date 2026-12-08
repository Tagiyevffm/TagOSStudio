import { useEffect, useMemo, useState } from 'react';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  CheckCircle2, Copy, Github, Plus, RefreshCw, Rocket, Sparkles, Trash2, X,
} from 'lucide-react';
import { api, ApiError, type ReleaseRecord } from '../lib/api';
import { relativeTime } from '../lib/format';
import { useAppStore } from '../stores/app';
import { ProjectSelect } from '../components/ProjectSelect';
import { Badge, EmptyState, InlineError, PageHeader, Spinner } from '../components/ui';

function errorText(error: unknown): string {
  return error instanceof ApiError ? error.message : error instanceof Error ? error.message : 'Release operation failed';
}

function isGithubRemote(remote: string | null | undefined): boolean {
  if (!remote) return false;
  return /github\.com[:/]/i.test(remote);
}

export function ReleasesPage() {
  const projects = useAppStore((s) => s.projects);
  const projectId = useAppStore((s) => s.projectId);
  const setProjectId = useAppStore((s) => s.setProjectId);
  const notify = useAppStore((s) => s.notify);
  const confirm = useAppStore((s) => s.requestConfirm);
  const project = projects.find((p) => p.id === projectId) ?? null;
  const [releases, setReleases] = useState<ReleaseRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [githubRelease, setGithubRelease] = useState<ReleaseRecord | null>(null);
  const [tag, setTag] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [tokenReady, setTokenReady] = useState(false);
  const [version, setVersion] = useState('');
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [checklist, setChecklist] = useState('');
  const [status, setStatus] = useState('draft');
  const [creating, setCreating] = useState(false);
  const [generating, setGenerating] = useState(false);

  const load = async () => {
    if (!projectId) { setReleases([]); return; }
    setLoading(true);
    try { setReleases(await api.listReleases(projectId)); setError(null); }
    catch (err) { setError(errorText(err)); }
    finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, [projectId]);
  useEffect(() => {
    void api.githubTokenStatus().then((s) => setTokenReady(s.configured)).catch(() => setTokenReady(false));
  }, []);

  const canGithub = Boolean(project?.isGitRepo && isGithubRemote(project.metadata.gitRemote) && tokenReady);

  const generateNotes = async () => {
    if (!project) return;
    setGenerating(true);
    try {
      const generated = await api.gitReleaseNotes(project.id, version || 'next');
      setNotes(generated);
      if (!generated.trim()) notify('info', 'No commit history available for notes');
    } catch (err) { notify('error', errorText(err)); }
    finally { setGenerating(false); }
  };

  const create = async () => {
    if (!project || !version.trim() || !title.trim()) return;
    setCreating(true);
    try {
      await api.createRelease(project.id, version.trim(), title.trim(), notes, checklist.split('\n').map((s) => s.trim()).filter(Boolean), status);
      setShowCreate(false);
      setVersion(''); setTitle(''); setNotes(''); setChecklist(''); setStatus('draft');
      await load();
      notify('success', 'Release record created locally');
    } catch (err) { notify('error', errorText(err)); }
    finally { setCreating(false); }
  };

  const setReleaseStatus = async (release: ReleaseRecord, next: string) => {
    try {
      await api.updateReleaseStatus(release.id, next);
      await load();
      notify('success', `Marked ${next}`);
    } catch (err) { notify('error', errorText(err)); }
  };

  const openGithub = (release: ReleaseRecord) => {
    setGithubRelease(release);
    setTag(`v${release.version.replace(/^v/i, '')}`);
  };

  const publish = () => {
    if (!project || !githubRelease) return;
    const release = githubRelease;
    const chosenTag = tag.trim();
    setShowCreate(false);
    confirm({
      title: 'Create GitHub draft release?',
      message: `Tag ${chosenTag} will be sent to GitHub for ${project.name} as a DRAFT release using the stored token. Releases are not published automatically. Existing tags with the same name must not conflict.`,
      confirmLabel: 'Create draft',
      action: async () => {
        setPublishing(true);
        try {
          const result = await api.createGithubDraftRelease(project.id, release.id, chosenTag, true);
          const url = typeof result.html_url === 'string' ? result.html_url : typeof result.url === 'string' ? result.url : null;
          notify('success', 'GitHub draft release created');
          setGithubRelease(null);
          if (url) await openUrl(url).catch(() => undefined);
        } finally { setPublishing(false); }
      },
    });
  };

  const remove = (release: ReleaseRecord) => confirm({
    title: 'Delete release record?',
    message: `The local record for ${release.version} will be deleted. GitHub releases and Git tags are not affected.`,
    confirmLabel: 'Delete record', danger: true,
    action: async () => { await api.deleteRelease(release.id, true); await load(); notify('success', 'Release record deleted'); },
  });

  const counts = useMemo(() => ({
    ready: releases.filter((r) => r.status === 'ready').length,
    drafts: releases.filter((r) => r.status === 'draft').length,
  }), [releases]);

  if (!project) {
    return (
      <div className="page">
        <PageHeader eyebrow="Delivery" title="Releases" description="Prepare and publish releases for a project." />
        <EmptyState icon={Rocket} title="Select a project" description="Add a project to prepare release notes and GitHub drafts." action={<button className="btn btn-primary" onClick={() => useAppStore.getState().navigate('projects')}>Open projects</button>} />
      </div>
    );
  }

  return (
    <div className="page">
      <PageHeader
        eyebrow="Delivery"
        title="Releases"
        description="Local release records with generated notes, readiness checklists and an explicit GitHub draft flow. Nothing is published automatically."
        actions={
          <>
            <ProjectSelect projects={projects} value={projectId} onChange={setProjectId} />
            <button className="btn btn-primary" onClick={() => { setShowCreate(true); setVersion(''); setTitle(''); setNotes(''); setChecklist(''); setStatus('draft'); }}><Plus size={13} /> New release</button>
          </>
        }
      />

      {error && <div className="mb-4"><InlineError message={error} onRetry={() => void load()} /></div>}

      <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-[10px] text-ink-muted">
        <Rocket size={12} className="text-accent" />
        <span className="text-ink">{project.name}</span>
        <span className="text-ink-faint">·</span>
        <span>{counts.ready} ready</span>
        <span>{counts.drafts} draft</span>
        <span className="ml-auto flex items-center gap-1.5"><Github size={11} />{tokenReady ? 'GitHub token stored' : 'No GitHub token'}</span>
      </div>

      {loading ? (
        <div className="card flex items-center justify-center gap-2 p-10 text-xs text-ink-muted"><Spinner /> Loading releases…</div>
      ) : releases.length === 0 ? (
        <EmptyState icon={Rocket} title="No release records" description="Create a release to capture version notes, a readiness checklist and an optional GitHub draft." action={<button className="btn btn-primary" onClick={() => setShowCreate(true)}><Plus size={13} /> New release</button>} />
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {releases.map((release) => (
            <article key={release.id} className="card flex flex-col p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2"><span className="font-mono text-xs text-accent">{release.version}</span><Badge tone={release.status === 'ready' ? 'success' : release.status === 'published' ? 'accent' : 'neutral'} dot>{release.status}</Badge></div>
                  <h2 className="mt-1 truncate text-sm font-medium text-ink">{release.title}</h2>
                  <p className="mt-0.5 text-[9px] text-ink-faint">Created {relativeTime(release.createdAt)}</p>
                </div>
                <button className="icon-btn h-7 w-7" onClick={() => remove(release)} title="Delete release record"><Trash2 size={12} /></button>
              </div>
              {release.notes && <p className="mt-2 line-clamp-3 whitespace-pre-wrap text-[10px] leading-relaxed text-ink-muted">{release.notes}</p>}
              {release.checklist.length > 0 && (
                <div className="mt-2.5 space-y-1 rounded-lg border border-line bg-bg-subtle/60 p-2">
                  {release.checklist.slice(0, 4).map((item, index) => (
                    <div key={`${release.id}-${index}`} className="flex items-start gap-1.5 text-[9px] text-ink-muted"><CheckCircle2 size={10} className="mt-0.5 shrink-0 text-success/70" /><span className="line-clamp-1">{item}</span></div>
                  ))}
                  {release.checklist.length > 4 && <div className="pl-[16px] text-[9px] text-ink-faint">+{release.checklist.length - 4} more</div>}
                </div>
              )}
              <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t border-line pt-2.5">
                <button className="btn btn-sm btn-ghost" onClick={() => void navigator.clipboard.writeText(release.notes).then(() => notify('success', 'Notes copied'))} disabled={!release.notes}><Copy size={10} /> Copy notes</button>
                {release.status === 'draft' ? (
                  <button className="btn btn-sm" onClick={() => void setReleaseStatus(release, 'ready')}><CheckCircle2 size={10} /> Mark ready</button>
                ) : (
                  <button className="btn btn-sm" onClick={() => void setReleaseStatus(release, 'draft')}>Back to draft</button>
                )}
                <button className="btn btn-sm ml-auto" onClick={() => openGithub(release)} disabled={!canGithub} title={canGithub ? 'Create a GitHub draft release' : 'Requires a GitHub origin and a stored token'}><Github size={10} /> GitHub draft</button>
              </div>
            </article>
          ))}
        </div>
      )}

      <div className="mt-4 flex items-center justify-between text-[9px] text-ink-faint">
        <span>Local release statuses are limited to draft and ready. Published state is managed by GitHub.</span>
        <button className="flex items-center gap-1 hover:text-ink-muted" onClick={() => void load()}><RefreshCw size={10} /> Reload</button>
      </div>

      {showCreate && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px] animate-fade-in" onMouseDown={(e) => { if (e.target === e.currentTarget) setShowCreate(false); }}>
          <div className="flex max-h-[86vh] w-full max-w-[620px] flex-col overflow-hidden rounded-xl border border-line-strong bg-surface shadow-pop animate-slide-up">
            <div className="flex items-center justify-between border-b border-line px-4 py-3"><div><h2 className="text-sm font-semibold">New release</h2><p className="mt-0.5 text-[10px] text-ink-faint">Stored locally for {project.name}.</p></div><button className="icon-btn" onClick={() => setShowCreate(false)}><X size={15} /></button></div>
            <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-4">
              <div className="grid grid-cols-3 gap-2">
                <div><label className="label">Version</label><input className="input font-mono" placeholder="1.0.0" value={version} onChange={(e) => setVersion(e.target.value)} maxLength={60} /></div>
                <div className="col-span-2"><label className="label">Title</label><input className="input" placeholder="Release name" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} /></div>
              </div>
              <div>
                <div className="flex items-center justify-between"><label className="label">Release notes</label><button className="flex items-center gap-1 text-[9px] text-ink-faint hover:text-ink" onClick={() => void generateNotes()} disabled={generating || !project.isGitRepo}>{generating ? <Spinner /> : <Sparkles size={10} />} Generate from Git</button></div>
                <textarea className="input min-h-[150px] resize-y font-mono text-[10px]" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Markdown release notes…" />
              </div>
              <div><label className="label">Readiness checklist <span className="normal-case text-ink-faint">(one per line)</span></label><textarea className="input min-h-[70px] resize-y font-mono text-[10px]" value={checklist} onChange={(e) => setChecklist(e.target.value)} placeholder={'Tests pass\nInstaller built\nChangelog reviewed'} /></div>
              <div><label className="label">Initial status</label><select className="input" value={status} onChange={(e) => setStatus(e.target.value)}><option value="draft">Draft</option><option value="ready">Ready</option></select></div>
            </div>
            <div className="flex justify-end gap-2 border-t border-line px-4 py-3"><button className="btn" onClick={() => setShowCreate(false)}>Cancel</button><button className="btn btn-primary" onClick={() => void create()} disabled={creating || !version.trim() || !title.trim()}>{creating ? <Spinner /> : <Plus size={12} />} Create record</button></div>
          </div>
        </div>
      )}

      {githubRelease && (
        <div className="fixed inset-0 z-40 grid place-items-center bg-black/60 p-4 backdrop-blur-[2px] animate-fade-in" onMouseDown={(e) => { if (e.target === e.currentTarget) setGithubRelease(null); }}>
          <div className="w-full max-w-[430px] rounded-xl border border-line-strong bg-surface p-4 shadow-pop animate-slide-up">
            <div className="flex items-start justify-between"><div><h2 className="text-sm font-semibold">GitHub draft release</h2><p className="mt-1 text-[10px] leading-relaxed text-ink-muted">{project.name} · {githubRelease.version}</p></div><button className="icon-btn" onClick={() => setGithubRelease(null)}><X size={15} /></button></div>
            <label className="label mt-3">Git tag</label>
            <input className="input font-mono" value={tag} onChange={(e) => setTag(e.target.value)} maxLength={80} />
            <p className="mt-2 text-[9px] leading-relaxed text-ink-faint">The tag should already exist on the remote or be created with the release per GitHub's behavior. This creates a draft only; TagOS never publishes it.</p>
            <div className="mt-3 flex justify-end gap-2"><button className="btn" onClick={() => setGithubRelease(null)}>Cancel</button><button className="btn btn-primary" onClick={publish} disabled={publishing || !tag.trim()}>{publishing ? <Spinner /> : <Github size={12} />} Create draft</button></div>
          </div>
        </div>
      )}
    </div>
  );
}
