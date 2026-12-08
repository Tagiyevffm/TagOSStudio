import { useEffect, useState } from 'react';
import {
  Activity, ArrowDownUp, ArrowUpRight, BookOpen, Bot, Cpu, FolderKanban, GitBranch,
  HardDrive, MemoryStick, Plus, RefreshCw, Rocket, Sparkles, SquareTerminal, Timer,
} from 'lucide-react';
import { api, ApiError, type DashboardSummary } from '../lib/api';
import { formatBps, formatBytes, formatPercent, formatUptime, relativeTime, shortPath } from '../lib/format';
import { useMonitorPolling } from '../lib/useMonitorPolling';
import { useMonitorStore } from '../stores/monitor';
import { useAppStore } from '../stores/app';
import { EmptyState, InlineError, Meter, PageHeader, SpinnerPage } from '../components/ui';

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return 'Late shift';
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

function errorText(error: unknown): string {
  return error instanceof ApiError ? error.message : error instanceof Error ? error.message : 'Could not load dashboard';
}

export function DashboardPage() {
  const projects = useAppStore((s) => s.projects);
  const projectsLoading = useAppStore((s) => s.projectsLoading);
  const loadProjects = useAppStore((s) => s.loadProjects);
  const navigate = useAppStore((s) => s.navigate);
  const openProject = useAppStore((s) => s.openProject);
  const settings = useAppStore((s) => s.settings);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const snapshot = useMonitorStore((s) => s.snapshot);
  const monitorError = useMonitorStore((s) => s.error);
  useMonitorPolling(Math.max(2000, settings.resourceRefreshMs));

  const load = async (background = false) => {
    if (background) setRefreshing(true); else setLoading(true);
    try {
      const data = await api.getDashboard();
      setSummary(data);
      setError(null);
      await loadProjects(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const recentProjects = [...projects]
    .sort((a, b) => new Date(b.lastOpenedAt ?? b.createdAt).getTime() - new Date(a.lastOpenedAt ?? a.createdAt).getTime())
    .slice(0, 6);

  const memoryPct = snapshot && snapshot.totalMemory > 0 ? (snapshot.usedMemory / snapshot.totalMemory) * 100 : 0;
  const disk = snapshot?.disks.find((d) => d.mountPoint.toUpperCase().startsWith('C:')) ?? snapshot?.disks[0];
  const diskPct = disk && disk.totalBytes > 0 ? ((disk.totalBytes - disk.availableBytes) / disk.totalBytes) * 100 : 0;

  return (
    <div className="page">
      <PageHeader
        eyebrow={`${greeting()} · local workspace`}
        title="Command center"
        description="A precise view of your projects, local tooling and system health. Everything is read from this machine."
        actions={
          <>
            <button className="btn" onClick={() => void load(true)} disabled={refreshing || loading}>
              <RefreshCw size={13} className={refreshing ? 'spinner' : ''} /> Refresh
            </button>
            <button className="btn btn-primary" onClick={() => navigate('projects')}>
              <Plus size={14} /> Add project
            </button>
          </>
        }
      />

      {error && <div className="mb-4"><InlineError message={error} onRetry={() => void load()} /></div>}

      {loading && !summary ? <SpinnerPage label="Reading workspace" /> : (
        <>
          <section className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            <div className="card p-3.5">
              <div className="flex items-center justify-between text-ink-faint"><span className="text-2xs font-medium uppercase tracking-[0.12em]">Projects</span><FolderKanban size={14} /></div>
              <div className="mt-2 flex items-end justify-between">
                <span className="text-2xl font-semibold tracking-tight">{summary?.totalProjects ?? projects.length}</span>
                <span className="text-[10px] text-ink-muted">{summary?.activeProjects ?? 0} active</span>
              </div>
              <div className="mt-2 text-[10px] text-ink-faint">{summary?.gitProjects ?? 0} linked to Git repositories</div>
            </div>
            <div className="card p-3.5">
              <div className="flex items-center justify-between text-ink-faint"><span className="text-2xs font-medium uppercase tracking-[0.12em]">AI providers</span><Sparkles size={14} /></div>
              <div className="mt-2 flex items-end justify-between">
                <span className="text-2xl font-semibold tracking-tight">{summary?.connectedProviders ?? 0}<span className="text-sm text-ink-faint">/{summary?.totalProviders ?? 0}</span></span>
                <span className="flex items-center gap-1 text-[10px] text-ink-muted"><Bot size={11} /> connected</span>
              </div>
              <div className="mt-2 text-[10px] text-ink-faint">{summary?.configuredModels ?? 0} cached models · no auto-load</div>
            </div>
            <div className="card p-3.5">
              <div className="flex items-center justify-between text-ink-faint"><span className="text-2xs font-medium uppercase tracking-[0.12em]">Knowledge</span><BookOpen size={14} /></div>
              <div className="mt-2 flex items-end justify-between">
                <span className="text-2xl font-semibold tracking-tight">{summary?.notesCount ?? 0}</span>
                <span className="text-[10px] text-ink-muted">{summary?.conversationsCount ?? 0} AI threads</span>
              </div>
              <div className="mt-2 text-[10px] text-ink-faint">Snippets, decisions and project notes</div>
            </div>
            <div className="card p-3.5">
              <div className="flex items-center justify-between text-ink-faint"><span className="text-2xs font-medium uppercase tracking-[0.12em]">Delivery</span><Rocket size={14} /></div>
              <div className="mt-2 flex items-end justify-between">
                <span className="text-2xl font-semibold tracking-tight">{summary?.releasesCount ?? 0}</span>
                <span className="text-[10px] text-ink-muted">{summary?.tasksRunning ?? 0} running task{summary?.tasksRunning === 1 ? '' : 's'}</span>
              </div>
              <div className="mt-2 text-[10px] text-ink-faint">Release records and Autopilot plans</div>
            </div>
          </section>

          <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.65fr)_minmax(300px,1fr)]">
            <div className="space-y-4">
              <section className="card overflow-hidden">
                <div className="flex items-center justify-between border-b border-line px-4 py-3">
                  <div>
                    <h2 className="text-xs font-semibold text-ink">Active workspace</h2>
                    <p className="mt-0.5 text-[10px] text-ink-faint">Recently opened projects, straight from SQLite.</p>
                  </div>
                  <button className="btn btn-sm btn-ghost" onClick={() => navigate('projects')}>View all <ArrowUpRight size={12} /></button>
                </div>
                {projectsLoading && recentProjects.length === 0 ? (
                  <SpinnerPage label="Loading projects" />
                ) : recentProjects.length === 0 ? (
                  <div className="p-4">
                    <EmptyState
                      icon={FolderKanban}
                      title="No projects registered"
                      description="Add a local repository to unlock Git status, terminals, notes and release helpers."
                      action={<button className="btn btn-primary" onClick={() => navigate('projects')}><Plus size={13} /> Add a project</button>}
                    />
                  </div>
                ) : (
                  <div className="divide-y divide-line">
                    {recentProjects.map((project) => (
                      <button key={project.id} onClick={() => openProject(project.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-hover/60">
                        <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line bg-bg-subtle font-mono text-[10px] text-accent">
                          {project.name.slice(0, 2).toUpperCase()}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-xs font-medium text-ink">{project.name}</span>
                            {project.isGitRepo && <GitBranch size={11} className="shrink-0 text-ink-faint" />}
                          </div>
                          <div className="mt-0.5 truncate font-mono text-[10px] text-ink-faint">{shortPath(project.path, 62)}</div>
                        </div>
                        <div className="hidden shrink-0 text-right sm:block">
                          <div className="text-[10px] text-ink-muted">{project.metadata.language ?? project.projectType}</div>
                          <div className="mt-0.5 text-[10px] text-ink-faint">{relativeTime(project.lastOpenedAt)}</div>
                        </div>
                        <ArrowUpRight size={13} className="shrink-0 text-ink-faint" />
                      </button>
                    ))}
                  </div>
                )}
              </section>

              <section className="card overflow-hidden">
                <div className="flex items-center justify-between border-b border-line px-4 py-3">
                  <div>
                    <h2 className="text-xs font-semibold text-ink">Recent activity</h2>
                    <p className="mt-0.5 text-[10px] text-ink-faint">Events recorded by TagOS as you work.</p>
                  </div>
                  <Activity size={14} className="text-ink-faint" />
                </div>
                {(summary?.recentActivity.length ?? 0) === 0 ? (
                  <div className="px-4 py-8 text-center text-xs text-ink-faint">Activity appears after your first project action, note or terminal command.</div>
                ) : (
                  <div className="divide-y divide-line/70">
                    {summary?.recentActivity.slice(0, 7).map((entry, index) => (
                      <div key={`${entry.at}-${index}`} className="flex items-start gap-3 px-4 py-2.5">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent/70" />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs text-ink">{entry.title}</div>
                          {entry.detail && <div className="mt-0.5 truncate text-[10px] text-ink-faint">{entry.detail}</div>}
                        </div>
                        <span className="shrink-0 text-[10px] text-ink-faint">{relativeTime(entry.at)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            <div className="space-y-4">
              <section className="card overflow-hidden">
                <div className="flex items-center justify-between border-b border-line px-4 py-3">
                  <div>
                    <h2 className="text-xs font-semibold text-ink">System pulse</h2>
                    <p className="mt-0.5 text-[10px] text-ink-faint">Sampled locally every {Math.round(Math.max(2000, settings.resourceRefreshMs) / 1000)}s.</p>
                  </div>
                  <span className="flex items-center gap-1.5 text-[10px] text-ink-faint"><span className="h-1.5 w-1.5 rounded-full bg-accent animate-pulse-soft" />live</span>
                </div>
                <div className="space-y-3.5 p-4">
                  {monitorError && <InlineError message={monitorError} />}
                  {!snapshot ? <div className="py-6 text-center text-xs text-ink-faint">Waiting for the first sample…</div> : (
                    <>
                      <div>
                        <div className="mb-1.5 flex items-center justify-between text-[11px]"><span className="flex items-center gap-1.5 text-ink-muted"><Cpu size={12} /> CPU</span><span className="mono text-ink">{formatPercent(snapshot.cpuUsage)}</span></div>
                        <Meter value={snapshot.cpuUsage} tone={snapshot.cpuUsage > 90 ? 'danger' : snapshot.cpuUsage > 70 ? 'warn' : 'accent'} />
                        <div className="mt-1 truncate text-[10px] text-ink-faint">{snapshot.cpuCores} threads · {snapshot.cpuName || 'Processor'}</div>
                      </div>
                      <div>
                        <div className="mb-1.5 flex items-center justify-between text-[11px]"><span className="flex items-center gap-1.5 text-ink-muted"><MemoryStick size={12} /> Memory</span><span className="mono text-ink">{formatBytes(snapshot.usedMemory)} / {formatBytes(snapshot.totalMemory)}</span></div>
                        <Meter value={memoryPct} tone={memoryPct > 90 ? 'danger' : memoryPct > 78 ? 'warn' : 'accent'} />
                      </div>
                      <div>
                        <div className="mb-1.5 flex items-center justify-between text-[11px]"><span className="flex items-center gap-1.5 text-ink-muted"><HardDrive size={12} /> {disk?.mountPoint ?? 'Disk'}</span><span className="mono text-ink">{formatBytes(disk?.availableBytes ?? 0)} free</span></div>
                        <Meter value={diskPct} tone={diskPct > 92 ? 'danger' : diskPct > 82 ? 'warn' : 'accent'} />
                      </div>
                      <div className="grid grid-cols-2 gap-2 border-t border-line pt-3">
                        <div className="flex items-center gap-2 text-[10px] text-ink-muted"><ArrowDownUp size={12} className="text-ink-faint" /><span className="mono">{formatBps(snapshot.networkRxBps)} ↓ / {formatBps(snapshot.networkTxBps)} ↑</span></div>
                        <div className="flex items-center justify-end gap-1.5 text-[10px] text-ink-muted"><Timer size={12} className="text-ink-faint" /> <span className="mono">{formatUptime(snapshot.uptimeSecs)}</span></div>
                      </div>
                      <div className="text-[10px] text-ink-faint">{snapshot.processCount} processes · {snapshot.hostName} · {snapshot.osName} {snapshot.osVersion}</div>
                    </>
                  )}
                  <button className="btn btn-sm w-full" onClick={() => navigate('resources')}><Activity size={12} /> Open Resources</button>
                </div>
              </section>

              <section className="card p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-xs font-semibold text-ink">Quick start</h2>
                  <SquareTerminal size={14} className="text-ink-faint" />
                </div>
                <div className="grid gap-2">
                  <button className="btn justify-start" onClick={() => navigate('command')}><SquareTerminal size={13} /> Open a terminal</button>
                  <button className="btn justify-start" onClick={() => navigate('agents')}><Sparkles size={13} /> Start an AI session</button>
                  <button className="btn justify-start" onClick={() => navigate('autopilot')}><Bot size={13} /> Plan a development task</button>
                </div>
                <div className="mt-3 border-t border-line pt-3 text-[10px] leading-relaxed text-ink-faint">
                  AI models only run when you send a message. Autopilot plans never execute until you approve them.
                </div>
              </section>

              {(summary?.recentCommands.length ?? 0) > 0 && (
                <section className="card overflow-hidden">
                  <div className="border-b border-line px-4 py-3"><h2 className="text-xs font-semibold text-ink">Recent commands</h2></div>
                  <div className="divide-y divide-line/60">
                    {summary?.recentCommands.slice(0, 4).map((entry) => (
                      <div key={entry.id} className="px-4 py-2">
                        <div className="truncate font-mono text-[10px] text-ink">{entry.command}</div>
                        <div className="mt-0.5 flex items-center justify-between text-[9px] text-ink-faint"><span>{entry.projectName ?? 'Workspace'}</span><span>{relativeTime(entry.startedAt)}</span></div>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
