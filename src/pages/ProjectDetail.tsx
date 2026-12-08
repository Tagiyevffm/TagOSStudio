import { useEffect, useState } from 'react';
import { openPath } from '@tauri-apps/plugin-opener';
import {
  ArrowLeft, Check, ChevronRight, Clock3, Code2, FileCode2, FlaskConical, FolderOpen,
  GitBranch, GitCommitHorizontal, GitPullRequest, NotebookPen, Play, Plus, RefreshCw,
  Rocket, Save, Sparkles, SquareTerminal, Trash2, X,
} from 'lucide-react';
import {
  api, ApiError, type GitStatus, type Note, type Project, type ProjectCommand,
} from '../lib/api';
import { formatDateTime, relativeTime, titleCase } from '../lib/format';
import { useAppStore } from '../stores/app';
import { useTerminalStore } from '../stores/terminal';
import { Badge, EmptyState, InlineError, PageHeader, Spinner } from '../components/ui';
import { MarkdownView } from '../components/MarkdownView';

type Tab = 'overview' | 'git' | 'notes';

function errorText(error: unknown): string {
  return error instanceof ApiError ? error.message : error instanceof Error ? error.message : 'Operation failed';
}

export function ProjectDetailPage() {
  const projectId = useAppStore((s) => s.projectId);
  const projects = useAppStore((s) => s.projects);
  const loadProjects = useAppStore((s) => s.loadProjects);
  const navigate = useAppStore((s) => s.navigate);
  const notify = useAppStore((s) => s.notify);
  const confirm = useAppStore((s) => s.requestConfirm);
  const startTerminal = useTerminalStore((s) => s.start);
  const runTerminal = useTerminalStore((s) => s.run);
  const [project, setProject] = useState<Project | null>(projects.find((p) => p.id === projectId) ?? null);
  const [tab, setTab] = useState<Tab>('overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [launching, setLaunching] = useState<string | null>(null);
  const [commands, setCommands] = useState<ProjectCommand[]>([]);
  const [git, setGit] = useState<GitStatus | null>(null);
  const [gitError, setGitError] = useState<string | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [history, setHistory] = useState<Array<{ id: string; command: string; startedAt: string; projectName: string | null }>>([]);

  useEffect(() => {
    if (!projectId) { setLoading(false); return; }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setGit(null);
    setNotes([]);
    (async () => {
      try {
        const found = await api.getProject(projectId);
        if (cancelled) return;
        setProject(found);
      } catch (err) {
        if (!cancelled) setError(errorText(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
      const [commandResult, gitResult, noteResult, historyResult] = await Promise.allSettled([
        api.listProjectCommands(projectId),
        api.gitStatus(projectId),
        api.listNotes(projectId),
        api.commandHistory(projectId, 12),
      ]);
      if (cancelled) return;
      if (commandResult.status === 'fulfilled') setCommands(commandResult.value);
      if (gitResult.status === 'fulfilled') setGit(gitResult.value);
      else setGitError(errorText(gitResult.reason));
      if (noteResult.status === 'fulfilled') setNotes(noteResult.value);
      if (historyResult.status === 'fulfilled') setHistory(historyResult.value);
    })();
    return () => { cancelled = true; };
  }, [projectId]);

  const launch = async (command: string, label: string) => {
    if (!project) return;
    setLaunching(label);
    try {
      const existing = useTerminalStore.getState().tabs.find((t) => t.projectId === project.id && t.running);
      const tab = existing ?? await startTerminal({ projectId: project.id, title: project.name });
      await runTerminal(tab.id, command);
      navigate('command');
    } catch (err) {
      notify('error', errorText(err));
    } finally {
      setLaunching(null);
    }
  };

  const removeProject = () => {
    if (!project) return;
    confirm({
      title: 'Remove project from workspace?',
      message: `${project.name} will be removed from TagOS along with its notes, saved commands and local release records. Files on disk are never touched.`,
      confirmLabel: 'Remove project',
      danger: true,
      action: async () => {
        await api.removeProject(project.id, true);
        await loadProjects(true);
        navigate('projects');
        notify('success', `${project.name} removed from the workspace`);
      },
    });
  };

  if (!projectId || (!loading && !project)) {
    return (
      <div className="page">
        <EmptyState icon={FileCode2} title="No project selected" description="Choose a project from the workspace to see its details." action={<button className="btn btn-primary" onClick={() => navigate('projects')}>Back to projects</button>} />
      </div>
    );
  }

  if (loading || !project) {
    return <div className="flex items-center justify-center gap-2 py-24 text-xs text-ink-muted"><Spinner /> Reading project…</div>;
  }

  return (
    <div className="page">
      <div className="mb-4 flex items-center gap-2 text-[10px] text-ink-faint">
        <button className="flex items-center gap-1 hover:text-ink-muted" onClick={() => navigate('projects')}><ArrowLeft size={12} /> Projects</button>
        <ChevronRight size={11} />
        <span className="text-ink-muted">{project.name}</span>
      </div>

      <PageHeader
        eyebrow="Project workspace"
        title={project.name}
        description={project.metadata.description ?? 'No description in the project manifest.'}
        actions={
          <>
            <button className="btn" onClick={() => void openPath(project.path).catch((err) => notify('error', errorText(err)))}><FolderOpen size={13} /> Open folder</button>
            <button className="btn" onClick={() => void launch(project.metadata.runCommand ?? (project.metadata.scripts[0]?.command ?? ''), 'run')} disabled={!project.metadata.runCommand && !project.metadata.scripts[0] || launching !== null}>
              {launching === 'run' ? <Spinner /> : <Play size={13} />} Run
            </button>
            <button className="btn btn-primary" onClick={() => navigate('command')}><SquareTerminal size={13} /> Terminal</button>
          </>
        }
      />

      {error && <div className="mb-4"><InlineError message={error} /></div>}

      <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2">
        <span className="font-mono text-[10px] text-ink-muted">{project.path}</span>
        <div className="ml-auto flex items-center gap-1.5">
          <Badge tone={project.status === 'active' ? 'success' : 'neutral'} dot>{titleCase(project.status)}</Badge>
          <Badge>{project.metadata.language ?? project.projectType}</Badge>
          {project.metadata.framework && <Badge>{project.metadata.framework}</Badge>}
        </div>
      </div>

      <div className="mb-4 flex items-center gap-1 border-b border-line">
        {(['overview', 'git', 'notes'] as Tab[]).map((item) => (
          <button
            key={item}
            onClick={() => setTab(item)}
            className={`relative px-3 py-2 text-xs capitalize transition-colors ${tab === item ? 'text-ink' : 'text-ink-muted hover:text-ink'}`}
          >
            {item === 'git' ? 'Git & changes' : item}
            {tab === item && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-accent" />}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(280px,1fr)]">
          <div className="space-y-4">
            <section className="card p-4">
              <div className="mb-3 flex items-center justify-between">
                <div><h2 className="text-xs font-semibold">Detected toolchain</h2><p className="mt-0.5 text-[10px] text-ink-faint">Commands discovered from manifests, not configured by hand.</p></div>
                <button className="btn btn-sm btn-ghost" onClick={() => void refreshProject(project.id, setProject, setGit, setError, loadProjects, notify)}><RefreshCw size={11} /> Rescan</button>
              </div>
              <div className="divide-y divide-line rounded-lg border border-line">
                <CommandRow label="Build" command={project.metadata.buildCommand} icon={Code2} launching={launching === 'build'} onRun={() => project.metadata.buildCommand && void launch(project.metadata.buildCommand, 'build')} />
                <CommandRow label="Test" command={project.metadata.testCommand} icon={FlaskConical} launching={launching === 'test'} onRun={() => project.metadata.testCommand && void launch(project.metadata.testCommand, 'test')} />
                <CommandRow label="Run" command={project.metadata.runCommand} icon={Play} launching={launching === 'run-command'} onRun={() => project.metadata.runCommand && void launch(project.metadata.runCommand, 'run-command')} />
              </div>
              {project.metadata.scripts.length > 0 && (
                <div className="mt-4">
                  <h3 className="mb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-faint">Manifest scripts</h3>
                  <div className="flex flex-wrap gap-1.5">
                    {project.metadata.scripts.map((script) => (
                      <button key={script.name} className="btn btn-sm" title={script.command} onClick={() => void launch(script.command, script.name)} disabled={launching !== null}>
                        {launching === script.name ? <Spinner /> : <Play size={10} />} {script.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </section>

            <ProjectCommands
              projectId={project.id}
              commands={commands}
              onChanged={async () => setCommands(await api.listProjectCommands(project.id))}
              onRun={(command, label) => void launch(command, label)}
              notify={notify}
            />

            <section className="card overflow-hidden">
              <div className="flex items-center justify-between border-b border-line px-4 py-3">
                <div><h2 className="text-xs font-semibold">Recent commands</h2><p className="mt-0.5 text-[10px] text-ink-faint">Recorded from terminals started in this project.</p></div>
                <Clock3 size={14} className="text-ink-faint" />
              </div>
              {history.length === 0 ? (
                <div className="px-4 py-6 text-center text-[11px] text-ink-faint">No commands yet. Run build, tests or a custom command to start the trail.</div>
              ) : (
                <div className="divide-y divide-line/60">
                  {history.slice(0, 6).map((entry) => (
                    <div key={entry.id} className="flex items-center gap-3 px-4 py-2">
                      <span className="font-mono text-[10px] text-ink-faint">$</span>
                      <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-ink">{entry.command}</span>
                      <span className="shrink-0 text-[9px] text-ink-faint">{relativeTime(entry.startedAt)}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <div className="space-y-4">
            <section className="card p-4">
              <h2 className="mb-3 text-xs font-semibold">Project facts</h2>
              <dl className="space-y-2.5">
                <Fact label="Type" value={titleCase(project.projectType)} />
                <Fact label="Language" value={project.metadata.language ?? '—'} />
                <Fact label="Framework" value={project.metadata.framework ?? '—'} />
                <Fact label="Version" value={project.metadata.version ?? '—'} />
                <Fact label="Package manager" value={project.packageManager ?? '—'} />
                <Fact label="Git branch" value={project.metadata.gitBranch ?? (project.isGitRepo ? '—' : 'No repository')} />
                <Fact label="Notes" value={String(notes.length)} />
                <Fact label="Added" value={formatDateTime(project.createdAt)} />
              </dl>
              {project.metadata.gitRemote && (
                <div className="mt-3 rounded-lg border border-line bg-bg-subtle px-2.5 py-2">
                  <div className="text-[9px] uppercase tracking-[0.1em] text-ink-faint">Origin</div>
                  <div className="mt-1 break-all font-mono text-[10px] text-ink-muted">{project.metadata.gitRemote}</div>
                </div>
              )}
            </section>

            <section className="card p-4">
              <h2 className="mb-2 text-xs font-semibold">Next moves</h2>
              <div className="grid gap-1.5">
                <button className="btn justify-start" onClick={() => navigate('agents')}><Sparkles size={13} /> Ask about this project</button>
                <button className="btn justify-start" onClick={() => navigate('autopilot')}><GitPullRequest size={13} /> Plan a development task</button>
                <button className="btn justify-start" onClick={() => navigate('releases')}><Rocket size={13} /> Prepare a release</button>
                <button className="btn justify-start" onClick={() => navigate('knowledge')}><NotebookPen size={13} /> Open knowledge base</button>
              </div>
            </section>

            <section className="card border-danger/20 p-4">
              <h2 className="text-xs font-semibold text-danger">Workspace control</h2>
              <p className="mt-1 text-[10px] leading-relaxed text-ink-muted">Removing the project only deletes TagOS metadata. The folder and its Git history remain untouched.</p>
              <button className="btn btn-danger mt-3 w-full" onClick={removeProject}><Trash2 size={12} /> Remove from workspace</button>
            </section>
          </div>
        </div>
      )}

      {tab === 'git' && <GitPanel project={project} status={git} error={gitError} onRefresh={async () => { try { setGit(await api.gitStatus(project.id)); setGitError(null); } catch (err) { setGitError(errorText(err)); } }} notify={notify} confirm={confirm} />}

      {tab === 'notes' && <NotesPanel project={project} notes={notes} setNotes={setNotes} />}
    </div>
  );
}

async function refreshProject(
  id: string, setProject: (p: Project) => void, setGit: (s: GitStatus) => void,
  setError: (s: string | null) => void, loadProjects: (force?: boolean) => Promise<void>,
  notify: (kind: 'success' | 'error' | 'info', message: string) => void,
) {
  try {
    const updated = await api.refreshProject(id);
    setProject(updated);
    setGit(await api.gitStatus(id));
    await loadProjects(true);
    setError(null);
    notify('success', 'Project metadata refreshed');
  } catch (err) {
    setError(errorText(err));
  }
}

function CommandRow({ label, command, icon: Icon, onRun, launching }: { label: string; command: string | null; icon: typeof Code2; onRun: () => void; launching: boolean }) {
  return (
    <div className="flex items-center gap-3 px-3 py-2.5">
      <Icon size={13} className="shrink-0 text-ink-faint" />
      <div className="min-w-0 flex-1">
        <div className="text-[10px] font-medium text-ink">{label}</div>
        <div className="truncate font-mono text-[10px] text-ink-faint">{command ?? 'not detected'}</div>
      </div>
      <button className="btn btn-sm" onClick={onRun} disabled={!command || launching}>{launching ? <Spinner /> : <Play size={10} />} Run</button>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3 text-[11px]">
      <dt className="shrink-0 text-ink-faint">{label}</dt>
      <dd className="min-w-0 break-words text-right text-ink-muted">{value}</dd>
    </div>
  );
}

function ProjectCommands({ projectId, commands, onChanged, onRun, notify }: {
  projectId: string; commands: ProjectCommand[]; onChanged: () => Promise<void>;
  onRun: (command: string, label: string) => void;
  notify: (kind: 'success' | 'error' | 'info', message: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState('');
  const [command, setCommand] = useState('');
  const [busy, setBusy] = useState(false);
  const confirm = useAppStore((s) => s.requestConfirm);

  const save = async () => {
    if (!label.trim() || !command.trim()) return;
    setBusy(true);
    try {
      await api.addProjectCommand(projectId, label.trim(), command.trim());
      await onChanged();
      setLabel(''); setCommand(''); setAdding(false);
      notify('success', 'Project command saved');
    } catch (err) {
      notify('error', errorText(err));
    } finally { setBusy(false); }
  };

  return (
    <section className="card p-4">
      <div className="mb-3 flex items-center justify-between">
        <div><h2 className="text-xs font-semibold">Saved commands</h2><p className="mt-0.5 text-[10px] text-ink-faint">Quick actions that run in this project's directory.</p></div>
        <button className="btn btn-sm" onClick={() => setAdding((v) => !v)}><Plus size={11} /> Add</button>
      </div>
      {adding && (
        <div className="mb-3 grid gap-2 rounded-lg border border-line bg-bg-subtle p-2.5">
          <input className="input" placeholder="Label (e.g. Lint)" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} />
          <input className="input font-mono" placeholder="Command (e.g. npm run lint)" value={command} onChange={(e) => setCommand(e.target.value)} maxLength={4000} />
          <div className="flex justify-end gap-2"><button className="btn btn-sm btn-ghost" onClick={() => setAdding(false)}>Cancel</button><button className="btn btn-sm btn-primary" onClick={() => void save()} disabled={busy || !label.trim() || !command.trim()}>{busy && <Spinner />} Save</button></div>
        </div>
      )}
      {commands.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line px-3 py-5 text-center text-[10px] text-ink-faint">No saved commands yet.</div>
      ) : (
        <div className="divide-y divide-line rounded-lg border border-line">
          {commands.map((item) => (
            <div key={item.id} className="flex items-center gap-2 px-3 py-2">
              <div className="min-w-0 flex-1"><div className="text-[11px] text-ink">{item.label}</div><div className="truncate font-mono text-[10px] text-ink-faint">{item.command}</div></div>
              <button className="icon-btn h-7 w-7" title="Run" onClick={() => onRun(item.command, item.label)}><Play size={11} /></button>
              <button className="icon-btn h-7 w-7" title="Delete" onClick={() => confirm({ title: 'Delete saved command?', message: `“${item.label}” will be removed. This does not affect your project files.`, confirmLabel: 'Delete', danger: true, action: async () => { await api.deleteProjectCommand(item.id, true); await onChanged(); } })}><Trash2 size={11} /></button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function GitPanel({ project, status, error, onRefresh, notify, confirm }: {
  project: Project; status: GitStatus | null; error: string | null;
  onRefresh: () => Promise<void>;
  notify: (kind: 'success' | 'error' | 'info', message: string) => void;
  confirm: (options: { title: string; message: string; confirmLabel?: string; danger?: boolean; action: () => Promise<void> }) => void;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [diff, setDiff] = useState<string | null>(null);
  const [stagedDiff, setStagedDiff] = useState(false);

  useEffect(() => {
    if (status) setSelected(new Set(status.files.map((f) => f.path)));
  }, [status]);

  const toggle = (path: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path); else next.add(path);
      return next;
    });
  };

  const suggest = async () => {
    setBusy('suggest');
    try { setMessage(await api.gitSuggestCommit(project.id)); }
    catch (err) { notify('error', errorText(err)); }
    finally { setBusy(null); }
  };

  const showDiff = async (staged: boolean) => {
    setBusy('diff');
    try { setDiff(await api.gitDiff(project.id, staged)); setStagedDiff(staged); }
    catch (err) { notify('error', errorText(err)); }
    finally { setBusy(null); }
  };

  if (!status) {
    return <div className="card p-6"><div className="flex items-center gap-2 text-xs text-ink-muted"><Spinner /> Reading Git status…</div>{error && <div className="mt-3"><InlineError message={error} onRetry={() => void onRefresh()} /></div>}</div>;
  }

  if (!status.isRepo) {
    return <EmptyState icon={GitBranch} title="Not a Git repository" description="Initialize Git in this folder to unlock status, diffs, commits and push. TagOS will never initialize a repository for you." />;
  }

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(300px,1fr)]">
      <div className="space-y-4">
        <section className="card overflow-hidden">
          <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
            <div className="grid h-8 w-8 place-items-center rounded-lg border border-line bg-bg-subtle text-accent"><GitBranch size={15} /></div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2"><span className="text-xs font-medium">{status.branch ?? 'detached HEAD'}</span>{status.clean ? <Badge tone="success" dot>clean</Badge> : <Badge tone="warn">{status.files.length} changed</Badge>}</div>
              <div className="mt-0.5 truncate font-mono text-[10px] text-ink-faint">{status.remoteUrl ?? 'no remote configured'}</div>
            </div>
            <div className="flex items-center gap-1.5 text-[10px] text-ink-muted"><span className="text-success">↑{status.ahead}</span><span className="text-warn">↓{status.behind}</span></div>
            <button className="icon-btn h-7 w-7" onClick={() => void onRefresh()} title="Refresh Git status"><RefreshCw size={12} /></button>
          </div>
          {error && <div className="border-b border-line p-3"><InlineError message={error} /></div>}
          {status.files.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-ink-faint">Working tree is clean. Nothing to commit.</div>
          ) : (
            <div className="divide-y divide-line/60">
              <div className="flex items-center justify-between px-4 py-2 text-[10px] text-ink-faint">
                <button className="flex items-center gap-1.5 hover:text-ink-muted" onClick={() => setSelected(selected.size === status.files.length ? new Set() : new Set(status.files.map((f) => f.path)))}>
                  <span className={`grid h-3.5 w-3.5 place-items-center rounded border ${selected.size === status.files.length ? 'border-accent bg-accent text-accent-ink' : 'border-line-strong'}`}>{selected.size === status.files.length && <Check size={9} />}</span>
                  {selected.size} of {status.files.length} selected
                </button>
                <span className="font-mono">{status.files.length} files</span>
              </div>
              {status.files.map((file) => (
                <button key={`${file.path}-${file.staged}`} onClick={() => toggle(file.path)} className="flex w-full items-center gap-2.5 px-4 py-2 text-left hover:bg-surface-hover/50">
                  <span className={`grid h-3.5 w-3.5 shrink-0 place-items-center rounded border ${selected.has(file.path) ? 'border-accent bg-accent text-accent-ink' : 'border-line-strong'}`}>{selected.has(file.path) && <Check size={9} />}</span>
                  <span className={`w-4 shrink-0 text-center font-mono text-[10px] ${file.staged ? 'text-success' : 'text-warn'}`}>{file.status}</span>
                  <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-ink-muted">{file.path}</span>
                  {file.staged && <span className="badge text-[9px]">staged</span>}
                </button>
              ))}
            </div>
          )}
          <div className="flex items-center gap-2 border-t border-line bg-bg-subtle/40 px-3 py-2">
            <button className="btn btn-sm btn-ghost" onClick={() => void showDiff(false)} disabled={busy !== null}>View working diff</button>
            <button className="btn btn-sm btn-ghost" onClick={() => void showDiff(true)} disabled={busy !== null}>Staged diff</button>
          </div>
        </section>

        <section className="card p-4">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-xs font-semibold">Commit changes</h2>
            <button className="btn btn-sm btn-ghost" onClick={() => void suggest()} disabled={busy !== null || status.files.length === 0}><Sparkles size={11} /> Suggest</button>
          </div>
          <textarea className="input min-h-[80px] resize-y font-mono text-[11px]" placeholder="Describe the change. Commit will stage only the selected files." value={message} onChange={(e) => setMessage(e.target.value)} maxLength={2000} />
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="text-[10px] text-ink-faint">Author identity comes from Settings, then Git config.</span>
            <button
              className="btn btn-primary btn-sm"
              disabled={!message.trim() || selected.size === 0 || busy !== null}
              onClick={() => confirm({
                title: 'Create Git commit?',
                message: `Commit ${selected.size} selected file${selected.size === 1 ? '' : 's'} to ${status.branch ?? 'HEAD'} with the message “${message.trim()}”?`,
                confirmLabel: 'Commit',
                action: async () => {
                  setBusy('commit');
                  try {
                    const output = await api.gitCommit(project.id, Array.from(selected), message.trim(), true);
                    notify('success', output.trim() || 'Commit created');
                    setMessage('');
                    await onRefresh();
                    setDiff(null);
                  } finally { setBusy(null); }
                },
              })}
            >
              {busy === 'commit' ? <Spinner /> : <GitCommitHorizontal size={12} />} Commit {selected.size > 0 ? selected.size : ''}
            </button>
          </div>
        </section>

        {diff !== null && (
          <section className="card overflow-hidden">
            <div className="flex items-center justify-between border-b border-line px-4 py-2.5"><h2 className="text-xs font-semibold">{stagedDiff ? 'Staged' : 'Working tree'} diff</h2><button className="icon-btn h-7 w-7" onClick={() => setDiff(null)}><X size={13} /></button></div>
            <pre className="max-h-[420px] overflow-auto whitespace-pre-wrap p-3 font-mono text-[10px] leading-relaxed text-ink-muted">{diff || 'No diff output.'}</pre>
          </section>
        )}
      </div>

      <div className="space-y-4">
        <section className="card p-4">
          <h2 className="mb-3 text-xs font-semibold">Sync</h2>
          <div className="space-y-2 text-[11px] text-ink-muted">
            <div className="flex items-center justify-between"><span>Branch</span><span className="font-mono text-ink">{status.branch ?? 'detached'}</span></div>
            <div className="flex items-center justify-between"><span>Upstream</span><span className="max-w-[160px] truncate font-mono text-ink">{status.upstream ?? 'not set'}</span></div>
            <div className="flex items-center justify-between"><span>Ahead / behind</span><span className="font-mono text-ink">{status.ahead} / {status.behind}</span></div>
          </div>
          <button
            className="btn mt-3 w-full"
            disabled={!status.remoteUrl || busy !== null}
            onClick={() => confirm({
              title: 'Push to remote?',
              message: `Push ${status.branch ?? 'the current branch'} to ${status.upstream ?? 'origin'}. This publishes commits to the remote repository.`,
              confirmLabel: 'Push commits',
              action: async () => {
                setBusy('push');
                try {
                  const output = await api.gitPush(project.id, null, true);
                  notify('success', output.trim() || 'Push completed');
                  await onRefresh();
                } finally { setBusy(null); }
              },
            })}
          >
            {busy === 'push' ? <Spinner /> : <GitPullRequest size={13} />} Push branch
          </button>
          <p className="mt-2 text-[10px] leading-relaxed text-ink-faint">Push requires explicit confirmation and never runs automatically.</p>
        </section>

        <section className="card overflow-hidden">
          <div className="border-b border-line px-4 py-2.5"><h2 className="text-xs font-semibold">Recent commits</h2></div>
          <div className="divide-y divide-line/60">
            {status.commits.length === 0 ? <div className="px-4 py-5 text-center text-[10px] text-ink-faint">No commits yet.</div> : status.commits.slice(0, 8).map((commit) => (
              <div key={commit.hash} className="px-4 py-2">
                <div className="truncate text-[10px] text-ink">{commit.subject}</div>
                <div className="mt-0.5 flex items-center justify-between text-[9px] text-ink-faint"><span className="font-mono">{commit.shortHash}</span><span>{commit.author} · {relativeTime(commit.date)}</span></div>
              </div>
            ))}
          </div>
        </section>

        {status.tags.length > 0 && (
          <section className="card p-4">
            <h2 className="mb-2 text-xs font-semibold">Tags</h2>
            <div className="flex flex-wrap gap-1">{status.tags.map((tag) => <span key={tag} className="badge font-mono">{tag}</span>)}</div>
          </section>
        )}
      </div>
    </div>
  );
}

function NotesPanel({ project, notes, setNotes }: { project: Project; notes: Note[]; setNotes: (notes: Note[]) => void }) {
  const notify = useAppStore((s) => s.notify);
  const confirm = useAppStore((s) => s.requestConfirm);
  const [editing, setEditing] = useState<Note | 'new' | null>(null);
  const [kind, setKind] = useState('note');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);

  const openNew = () => { setEditing('new'); setKind('note'); setTitle(''); setBody(''); };
  const openEdit = (note: Note) => { setEditing(note); setKind(note.kind); setTitle(note.title); setBody(note.content); };

  const save = async () => {
    if (!title.trim() || !body.trim()) return;
    setBusy(true);
    try {
      if (editing === 'new') await api.createNote(project.id, kind, title.trim(), body);
      else if (editing) await api.updateNote(editing.id, kind, title.trim(), body);
      setNotes(await api.listNotes(project.id));
      setEditing(null);
      notify('success', 'Note saved');
    } catch (err) { notify('error', errorText(err)); }
    finally { setBusy(false); }
  };

  const remove = (note: Note) => confirm({
    title: 'Delete note?',
    message: `“${note.title}” will be permanently deleted from the local knowledge base.`,
    confirmLabel: 'Delete note', danger: true,
    action: async () => { await api.deleteNote(note.id, true); setNotes(await api.listNotes(project.id)); notify('success', 'Note deleted'); },
  });

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(300px,1fr)]">
      <section className="card overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <div><h2 className="text-xs font-semibold">Project notes</h2><p className="mt-0.5 text-[10px] text-ink-faint">Decisions, snippets and references stored in SQLite.</p></div>
          <button className="btn btn-sm btn-primary" onClick={openNew}><Plus size={11} /> New note</button>
        </div>
        {notes.length === 0 ? (
          <div className="p-4"><EmptyState icon={NotebookPen} title="No notes yet" description="Capture the next decision, a useful command or a link worth keeping." action={<button className="btn btn-sm" onClick={openNew}><Plus size={11} /> Write the first note</button>} /></div>
        ) : (
          <div className="divide-y divide-line/70">
            {notes.map((note) => (
              <button key={note.id} className="w-full px-4 py-3 text-left hover:bg-surface-hover/50" onClick={() => openEdit(note)}>
                <div className="flex items-center gap-2"><span className="badge">{note.kind}</span><span className="truncate text-xs font-medium text-ink">{note.title}</span><span className="ml-auto shrink-0 text-[9px] text-ink-faint">{relativeTime(note.updatedAt)}</span></div>
                <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-[10px] leading-relaxed text-ink-muted">{note.content}</p>
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="card p-4">
        <h2 className="mb-2 text-xs font-semibold">Selected note</h2>
        {editing ? (
          <div className="space-y-2.5">
            <div><label className="label">Kind</label><select className="input" value={kind} onChange={(e) => setKind(e.target.value)}><option value="note">Note</option><option value="snippet">Snippet</option><option value="decision">Decision</option><option value="reference">Reference</option></select></div>
            <div><label className="label">Title</label><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="A clear title" /></div>
            <div><label className="label">Content</label><textarea className="input min-h-[180px] resize-y font-mono text-[11px]" value={body} onChange={(e) => setBody(e.target.value)} placeholder="Markdown is supported" /></div>
            <div className="flex items-center justify-between gap-2">
              <button className="btn btn-sm btn-ghost" onClick={() => setEditing(null)}>Cancel</button>
              <div className="flex gap-2">
                {editing !== 'new' && <button className="btn btn-sm btn-danger" onClick={() => remove(editing)}><Trash2 size={11} /></button>}
                <button className="btn btn-sm btn-primary" onClick={() => void save()} disabled={busy || !title.trim() || !body.trim()}>{busy ? <Spinner /> : <Save size={11} />} Save note</button>
              </div>
            </div>
            {editing !== 'new' && <div className="mt-2 border-t border-line pt-2"><MarkdownView content={body} /></div>}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-line px-3 py-8 text-center text-[10px] text-ink-faint">Select a note to edit or preview it. Notes support Markdown.</div>
        )}
      </section>
    </div>
  );
}
