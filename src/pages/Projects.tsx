import { useEffect, useMemo, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import {
  Check, FolderKanban, GitBranch, Plus, RefreshCw, ScanSearch, Search, X,
} from 'lucide-react';
import { api, ApiError, type Project, type ScanResult } from '../lib/api';
import { relativeTime, shortPath, titleCase } from '../lib/format';
import { useAppStore } from '../stores/app';
import { Badge, EmptyState, InlineError, PageHeader, Spinner } from '../components/ui';

const STATUS_TONE = { active: 'success', paused: 'warn', archived: 'neutral' } as const;

function errorText(error: unknown): string {
  return error instanceof ApiError ? error.message : error instanceof Error ? error.message : 'Operation failed';
}

export function ProjectsPage() {
  const projects = useAppStore((s) => s.projects);
  const loading = useAppStore((s) => s.projectsLoading);
  const loadProjects = useAppStore((s) => s.loadProjects);
  const openProject = useAppStore((s) => s.openProject);
  const navigate = useAppStore((s) => s.navigate);
  const notify = useAppStore((s) => s.notify);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'active' | 'paused' | 'archived'>('all');
  const [adding, setAdding] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [registering, setRegistering] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { void loadProjects(); }, [loadProjects]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return projects.filter((project) => {
      if (filter !== 'all' && project.status !== filter) return false;
      if (!needle) return true;
      return `${project.name} ${project.path} ${project.metadata.language ?? ''} ${project.projectType}`.toLowerCase().includes(needle);
    });
  }, [projects, query, filter]);

  const addProject = async () => {
    setAdding(true);
    setError(null);
    try {
      const selected = await open({ directory: true, multiple: false, title: 'Select a project folder' });
      if (typeof selected !== 'string') return;
      const project = await api.addProject(selected);
      await loadProjects(true);
      notify('success', `${project.name} added to the workspace`);
      openProject(project.id);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setAdding(false);
    }
  };

  const scanWorkspace = async () => {
    setScanning(true);
    setError(null);
    try {
      const result = await api.scanProjects();
      setScan(result);
      if (result.candidates.length === 0) notify('info', 'No new projects found in the configured scan folders');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setScanning(false);
    }
  };

  const registerCandidate = async (candidatePath: string) => {
    setRegistering(candidatePath);
    try {
      const project = await api.addProject(candidatePath);
      setScan((current) => current ? {
        ...current,
        candidates: current.candidates.map((c) => c.path === candidatePath ? { ...c, registered: true } : c),
      } : current);
      await loadProjects(true);
      notify('success', `${project.name} added`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setRegistering(null);
    }
  };

  return (
    <div className="page">
      <PageHeader
        eyebrow="Workspace"
        title="Projects"
        description="Local repositories detected from their manifests and Git metadata. TagOS never copies or modifies project files."
        actions={
          <>
            <button className="btn" onClick={() => void scanWorkspace()} disabled={scanning}>
              {scanning ? <Spinner /> : <ScanSearch size={14} />} Scan folders
            </button>
            <button className="btn btn-primary" onClick={() => void addProject()} disabled={adding}>
              {adding ? <Spinner /> : <Plus size={14} />} Add project
            </button>
          </>
        }
      />

      {error && <div className="mb-4"><InlineError message={error} /></div>}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-[320px]">
          <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter by name, path or language…"
            className="input pl-8"
          />
        </div>
        <div className="flex rounded-lg border border-line bg-surface p-0.5">
          {(['all', 'active', 'paused', 'archived'] as const).map((status) => (
            <button
              key={status}
              onClick={() => setFilter(status)}
              className={`rounded-md px-2.5 py-1 text-[10px] font-medium capitalize transition-colors ${filter === status ? 'bg-surface-raised text-ink' : 'text-ink-faint hover:text-ink-muted'}`}
            >
              {status}
            </button>
          ))}
        </div>
      </div>

      {loading && projects.length === 0 ? (
        <div className="flex items-center justify-center gap-2 py-24 text-xs text-ink-muted"><Spinner /> Loading projects…</div>
      ) : visible.length === 0 ? (
        <EmptyState
          icon={FolderKanban}
          title={projects.length === 0 ? 'Your workspace is empty' : 'No projects match this view'}
          description={projects.length === 0
            ? 'Add a local folder or scan the configured directories. TagOS reads manifests, Git metadata and nothing else.'
            : 'Adjust the search or status filter to find a project.'}
          action={projects.length === 0
            ? <button className="btn btn-primary" onClick={() => void addProject()}><Plus size={13} /> Add project</button>
            : <button className="btn" onClick={() => { setQuery(''); setFilter('all'); }}>Clear filters</button>}
        />
      ) : (
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 2xl:grid-cols-3">
          {visible.map((project) => (
            <ProjectCard key={project.id} project={project} onOpen={() => openProject(project.id)} />
          ))}
        </div>
      )}

      <div className="mt-5 flex items-center justify-between text-[10px] text-ink-faint">
        <span>{visible.length} of {projects.length} projects</span>
        <button className="flex items-center gap-1.5 hover:text-ink-muted" onClick={() => void loadProjects(true)}>
          <RefreshCw size={11} /> Refresh metadata
        </button>
      </div>

      {scan && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px] animate-fade-in" onMouseDown={(event) => { if (event.target === event.currentTarget) setScan(null); }}>
          <div className="flex max-h-[80vh] w-full max-w-[660px] flex-col overflow-hidden rounded-xl border border-line-strong bg-surface shadow-pop animate-slide-up">
            <div className="flex items-start justify-between border-b border-line px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold">Scan results</h2>
                <p className="mt-0.5 text-[10px] text-ink-faint">
                  {scan.candidates.length} candidate{scan.candidates.length === 1 ? '' : 's'} across {scan.roots.length} configured root{scan.roots.length === 1 ? '' : 's'}.
                </p>
              </div>
              <button className="icon-btn" onClick={() => setScan(null)}><X size={15} /></button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {scan.candidates.length === 0 ? (
                <div className="px-4 py-12 text-center text-xs text-ink-faint">No new projects found. Adjust scan folders in Settings.</div>
              ) : scan.candidates.map((candidate) => (
                <div key={candidate.path} className="flex items-center gap-3 border-b border-line/70 px-4 py-3 last:border-0">
                  <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line bg-bg-subtle text-ink-faint"><FolderKanban size={14} /></div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2"><span className="truncate text-xs font-medium">{candidate.name}</span>{candidate.isGitRepo && <GitBranch size={11} className="text-ink-faint" />}</div>
                    <div className="truncate font-mono text-[10px] text-ink-faint">{shortPath(candidate.path, 74)}</div>
                    <div className="mt-1 flex flex-wrap gap-1">{candidate.markers.slice(0, 4).map((marker) => <span key={marker} className="badge">{marker}</span>)}</div>
                  </div>
                  {candidate.registered ? (
                    <span className="flex items-center gap-1 text-[10px] text-success"><Check size={12} /> Added</span>
                  ) : (
                    <button className="btn btn-sm" onClick={() => void registerCandidate(candidate.path)} disabled={registering === candidate.path}>
                      {registering === candidate.path ? <Spinner /> : <Plus size={11} />} Add
                    </button>
                  )}
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between border-t border-line px-4 py-2.5 text-[10px] text-ink-faint">
              <span>Scanned {relativeTime(scan.scannedAt)}</span>
              <div className="flex items-center gap-2">
                <button className="btn btn-sm btn-ghost" onClick={() => { setScan(null); navigate('settings'); }}>Configure folders</button>
                <button className="btn btn-sm" onClick={() => setScan(null)}>Done</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ProjectCard({ project, onOpen }: { project: Project; onOpen: () => void }) {
  const tone = STATUS_TONE[project.status as keyof typeof STATUS_TONE] ?? 'accent';
  return (
    <button
      onClick={onOpen}
      className="card group flex h-full flex-col p-3.5 text-left transition-colors hover:border-line-strong hover:bg-surface-raised/40"
    >
      <div className="flex items-start gap-3">
        <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-line bg-bg-subtle font-mono text-[11px] text-accent">
          {project.name.slice(0, 2).toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-[13px] font-medium text-ink">{project.name}</span>
            <Badge tone={tone}>{titleCase(project.status)}</Badge>
          </div>
          <div className="mt-0.5 truncate font-mono text-[10px] text-ink-faint">{shortPath(project.path, 54)}</div>
        </div>
      </div>
      <p className="mt-3 line-clamp-2 min-h-[30px] text-[11px] leading-relaxed text-ink-muted">
        {project.metadata.description ?? 'No project description found in its manifest.'}
      </p>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <span className="badge">{project.metadata.language ?? project.projectType}</span>
        {project.metadata.framework && <span className="badge">{project.metadata.framework}</span>}
        {project.packageManager && <span className="badge">{project.packageManager}</span>}
        {project.metadata.hasTests && <span className="badge border-success/20 text-success">tests</span>}
      </div>
      <div className="mt-3 flex items-center justify-between border-t border-line pt-2.5 text-[10px] text-ink-faint">
        <span className="flex items-center gap-1.5 truncate">
          {project.isGitRepo ? <><GitBranch size={11} /><span className="truncate">{project.metadata.gitBranch ?? 'git'}</span></> : <span>no repository</span>}
        </span>
        <span>{relativeTime(project.lastOpenedAt)}</span>
      </div>
    </button>
  );
}
