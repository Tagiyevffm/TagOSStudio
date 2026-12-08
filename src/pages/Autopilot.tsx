import { useEffect, useMemo, useState } from 'react';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import {
  AlertTriangle, Bot, CheckCircle2, ChevronRight, Clock3, Play, Plus, RefreshCw,
  ShieldAlert, Square, Trash2, X,
} from 'lucide-react';
import {
  api, ApiError, type AutopilotEvent, type DevelopmentTask, type TaskLogEntry,
} from '../lib/api';
import { formatDateTime, relativeTime } from '../lib/format';
import { useAppStore } from '../stores/app';
import { ProjectSelect } from '../components/ProjectSelect';
import { Badge, EmptyState, InlineError, PageHeader, Spinner } from '../components/ui';
import { MarkdownView } from '../components/MarkdownView';

const TASK_TYPES = [
  { id: 'full_check', label: 'Full check', hint: 'Detected build + test commands' },
  { id: 'build', label: 'Build', hint: 'Run the detected build command' },
  { id: 'tests', label: 'Tests', hint: 'Run the detected test command' },
  { id: 'release_prep', label: 'Release prep', hint: 'Tests, build and a release reminder' },
  { id: 'custom', label: 'Custom command', hint: 'One exact command you provide' },
];

function errorText(error: unknown): string {
  return error instanceof ApiError ? error.message : error instanceof Error ? error.message : 'Autopilot operation failed';
}

function statusTone(status: string): 'success' | 'warn' | 'danger' | 'accent' | 'neutral' {
  if (status === 'completed') return 'success';
  if (status === 'running') return 'accent';
  if (status === 'failed') return 'danger';
  if (status === 'cancelled') return 'warn';
  return 'neutral';
}

export function AutopilotPage() {
  const projects = useAppStore((s) => s.projects);
  const projectId = useAppStore((s) => s.projectId);
  const setProjectId = useAppStore((s) => s.setProjectId);
  const notify = useAppStore((s) => s.notify);
  const confirm = useAppStore((s) => s.requestConfirm);
  const project = projects.find((p) => p.id === projectId) ?? null;
  const [tasks, setTasks] = useState<DevelopmentTask[]>([]);
  const [selected, setSelected] = useState<DevelopmentTask | null>(null);
  const [logs, setLogs] = useState<TaskLogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPlan, setShowPlan] = useState(false);
  const [taskType, setTaskType] = useState('full_check');
  const [custom, setCustom] = useState('');
  const [timeoutSecs, setTimeoutSecs] = useState(600);
  const [creating, setCreating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const loadTasks = async () => {
    if (!projectId) { setTasks([]); setSelected(null); return; }
    setLoading(true);
    try {
      const list = await api.listAutopilotTasks(projectId, 50);
      setTasks(list);
      setSelected((current) => current ? list.find((t) => t.id === current.id) ?? list[0] ?? null : list[0] ?? null);
      setError(null);
    } catch (err) { setError(errorText(err)); }
    finally { setLoading(false); }
  };

  const loadDetail = async (task: DevelopmentTask) => {
    try {
      const [fresh, logsResult] = await Promise.all([api.getAutopilotTask(task.id), api.autopilotLogs(task.id, 500)]);
      setSelected(fresh);
      setLogs(logsResult);
      setTasks((current) => current.map((item) => item.id === fresh.id ? fresh : item));
    } catch (err) { setError(errorText(err)); }
  };

  useEffect(() => { void loadTasks(); }, [projectId]);

  useEffect(() => {
    if (!selected) { setLogs([]); return; }
    void api.autopilotLogs(selected.id, 500).then(setLogs).catch(() => setLogs([]));
  }, [selected?.id]);

  useEffect(() => {
    let unlisten: UnlistenFn | undefined;
    let mounted = true;
    void listen<AutopilotEvent>('autopilot://event', (event) => {
      if (!mounted) return;
      const taskId = event.payload.taskId;
      window.setTimeout(() => {
        if (!mounted) return;
        void (async () => {
          try {
            const fresh = await api.getAutopilotTask(taskId);
            setTasks((current) => current.map((item) => item.id === taskId ? fresh : item));
            if (selected?.id === taskId) {
              setSelected(fresh);
              setLogs(await api.autopilotLogs(taskId, 500));
            }
            if (fresh.status === 'completed' || fresh.status === 'failed' || fresh.status === 'cancelled') {
              await loadTasks();
            }
          } catch { /* task may not be in the current project filter */ }
        })();
      }, 120);
    }).then((fn) => { if (mounted) unlisten = fn; else fn(); }).catch(() => undefined);
    return () => { mounted = false; unlisten?.(); };
  }, [selected?.id, projectId]);

  const createPlan = async () => {
    if (!project) return;
    if (taskType === 'custom' && !custom.trim()) { notify('error', 'Enter the exact custom command'); return; }
    setCreating(true);
    try {
      const task = await api.createAutopilotPlan(project.id, taskType, taskType === 'custom' ? custom.trim() : null, timeoutSecs);
      setShowPlan(false);
      setCustom('');
      await loadTasks();
      setSelected(task);
      notify('success', 'Plan generated. Nothing has run yet.');
    } catch (err) { notify('error', errorText(err)); }
    finally { setCreating(false); }
  };

  const approve = () => {
    if (!selected) return;
    const task = selected;
    const commandCount = task.plan.filter((step) => step.command).length;
    confirm({
      title: 'Approve and execute plan?',
      message: `${task.plan.length} steps (${commandCount} command${commandCount === 1 ? '' : 's'}) will run in ${project?.path ?? 'the project directory'}. Commands execute as your Windows user with a ${selected.plan[0]?.timeoutSecs ?? timeoutSecs}s step timeout. The exact commands are visible in the plan.`,
      confirmLabel: 'Approve & run', danger: true,
      action: async () => {
        await api.approveAutopilotTask(task.id, true);
        const fresh = await api.getAutopilotTask(task.id);
        setSelected(fresh);
        setLogs(await api.autopilotLogs(task.id, 500));
        notify('info', 'Autopilot execution started');
      },
    });
  };

  const cancel = async () => {
    if (!selected) return;
    try {
      await api.cancelAutopilotTask(selected.id);
      notify('info', 'Cancellation requested');
      await loadDetail(selected);
    } catch (err) { notify('error', errorText(err)); }
  };

  const remove = (task: DevelopmentTask) => confirm({
    title: 'Delete Autopilot task?',
    message: `The plan, logs and report for “${task.title}” will be permanently deleted from local storage.`,
    confirmLabel: 'Delete task', danger: true,
    action: async () => { await api.deleteAutopilotTask(task.id, true); setSelected(null); await loadTasks(); notify('success', 'Task deleted'); },
  });

  const refresh = async () => {
    setRefreshing(true);
    await loadTasks();
    if (selected) await loadDetail(selected);
    setRefreshing(false);
  };

  const commandSteps = useMemo(() => selected?.plan.filter((step) => step.command).length ?? 0, [selected]);

  if (!project) {
    return (
      <div className="page">
        <PageHeader eyebrow="Guarded automation" title="Autopilot" description="Generate a plan from detected commands, review it, then approve execution." />
        <EmptyState icon={Bot} title="Select a project" description="Autopilot plans run inside a project directory using its detected build and test commands." action={<button className="btn btn-primary" onClick={() => useAppStore.getState().navigate('projects')}>Open projects</button>} />
      </div>
    );
  }

  return (
    <div className="page">
      <PageHeader
        eyebrow="Guarded automation"
        title="Autopilot"
        description="Plans are composed from real project metadata. Execution only starts after an explicit approval and can always be cancelled."
        actions={
          <>
            <ProjectSelect projects={projects} value={projectId} onChange={setProjectId} />
            <button className="btn" onClick={() => void refresh()} disabled={refreshing}><RefreshCw size={13} className={refreshing ? 'spinner' : ''} /></button>
            <button className="btn btn-primary" onClick={() => setShowPlan(true)}><Plus size={13} /> New plan</button>
          </>
        }
      />

      {error && <div className="mb-4"><InlineError message={error} onRetry={() => void loadTasks()} /></div>}

      <div className="mb-4 flex items-start gap-2 rounded-lg border border-accent/20 bg-accent/[0.04] px-3 py-2 text-[10px] leading-relaxed text-ink-muted">
        <ShieldAlert size={13} className="mt-0.5 shrink-0 text-accent" />
        <span><strong className="text-ink">Plans never self-execute.</strong> TagOS shows every command with its working directory and timeout. Approval is a separate, explicit action; no commit, push or release is performed by Autopilot.</span>
      </div>

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-[310px_minmax(0,1fr)]">
        <aside className="flex flex-col gap-2">
          <div className="flex items-center justify-between px-1"><span className="text-[10px] font-medium text-ink-muted">{tasks.length} task{tasks.length === 1 ? '' : 's'}</span><span className="text-[9px] text-ink-faint">{project.name}</span></div>
          {loading ? (
            <div className="card flex items-center justify-center gap-2 p-8 text-[10px] text-ink-muted"><Spinner /> Loading plans…</div>
          ) : tasks.length === 0 ? (
            <div className="card p-4"><EmptyState icon={Bot} title="No plans yet" description="Generate a plan for a build, test run or release preparation." action={<button className="btn btn-sm" onClick={() => setShowPlan(true)}><Plus size={11} /> New plan</button>} /></div>
          ) : tasks.map((task) => (
            <button key={task.id} onClick={() => setSelected(task)} className={`card p-3 text-left transition-colors hover:border-line-strong ${selected?.id === task.id ? 'border-accent/30 bg-surface-raised/50' : ''}`}>
              <div className="flex items-start gap-2">
                <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${task.status === 'running' ? 'bg-accent animate-pulse-soft' : task.status === 'completed' ? 'bg-success' : task.status === 'failed' ? 'bg-danger' : task.status === 'cancelled' ? 'bg-warn' : 'bg-ink-faint'}`} />
                <div className="min-w-0 flex-1"><div className="truncate text-[11px] font-medium text-ink">{task.title}</div><div className="mt-0.5 flex items-center gap-1.5 text-[9px] text-ink-faint"><span>{task.taskType.replace('_', ' ')}</span><span>·</span><span>{relativeTime(task.createdAt)}</span></div></div>
                <ChevronRight size={11} className="mt-1 shrink-0 text-ink-faint" />
              </div>
              <div className="mt-1.5 flex items-center justify-between"><Badge tone={statusTone(task.status)} dot>{task.status}</Badge><span className="text-[9px] text-ink-faint">{task.plan.length} steps</span></div>
            </button>
          ))}
        </aside>

        <section className="min-w-0">
          {!selected ? (
            <div className="card p-6"><EmptyState icon={Bot} title="Select a task" description="Review its plan, logs and final report here." /></div>
          ) : (
            <div className="space-y-3">
              <div className="card overflow-hidden">
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line px-4 py-3">
                  <div><div className="flex items-center gap-2"><h2 className="text-sm font-semibold text-ink">{selected.title}</h2><Badge tone={statusTone(selected.status)} dot>{selected.status}</Badge></div><p className="mt-0.5 text-[9px] text-ink-faint">Created {formatDateTime(selected.createdAt)}{selected.startedAt ? ` · started ${formatDateTime(selected.startedAt)}` : ''}{selected.finishedAt ? ` · finished ${formatDateTime(selected.finishedAt)}` : ''}</p></div>
                  <div className="flex items-center gap-1.5">
                    {selected.status === 'running' && <button className="btn btn-sm btn-danger" onClick={() => void cancel()}><Square size={10} /> Cancel</button>}
                    <button className="icon-btn h-7 w-7" onClick={() => void refresh()} title="Refresh"><RefreshCw size={11} /></button>
                    <button className="icon-btn h-7 w-7" onClick={() => remove(selected)} disabled={selected.status === 'running'} title="Delete task"><Trash2 size={11} /></button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 p-4 text-[10px] sm:grid-cols-4">
                  <div><div className="text-ink-faint">Task type</div><div className="mt-0.5 text-ink">{selected.taskType.replace('_', ' ')}</div></div>
                  <div><div className="text-ink-faint">Steps</div><div className="mt-0.5 text-ink">{selected.plan.length} ({commandSteps} commands)</div></div>
                  <div><div className="text-ink-faint">Timeout</div><div className="mt-0.5 text-ink">{selected.plan[0]?.timeoutSecs ?? timeoutSecs}s / step</div></div>
                  <div><div className="text-ink-faint">Working dir</div><div className="mt-0.5 truncate font-mono text-ink" title={project.path}>{project.path}</div></div>
                </div>
                {selected.status === 'planned' && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-line bg-warn/[0.04] px-4 py-2.5">
                    <AlertTriangle size={13} className="text-warn" />
                    <span className="text-[10px] text-ink-muted">Nothing has run. Review every command below, then approve explicitly.</span>
                    <button className="btn btn-sm btn-primary ml-auto" onClick={approve}><Play size={10} /> Approve & run</button>
                  </div>
                )}
                {selected.status === 'running' && (
                  <div className="flex items-center gap-2 border-t border-line bg-accent/[0.04] px-4 py-2.5 text-[10px] text-ink-muted"><Spinner /> Executing approved steps. Live events update this view.</div>
                )}
              </div>

              <div className="card overflow-hidden">
                <div className="border-b border-line px-4 py-2.5"><h3 className="text-xs font-semibold">Execution plan</h3><p className="mt-0.5 text-[9px] text-ink-faint">Exact commands and rationale. Note-only steps are informational.</p></div>
                <div className="divide-y divide-line/70">
                  {selected.plan.map((step, index) => (
                    <div key={step.id} className="px-4 py-3">
                      <div className="flex items-start gap-2.5">
                        <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border border-line bg-bg-subtle font-mono text-[9px] text-ink-faint">{index + 1}</span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5"><span className="text-[11px] font-medium text-ink">{step.title}</span><Badge tone={step.risk === 'high' ? 'danger' : step.risk === 'medium' ? 'warn' : 'neutral'}>{step.risk} risk</Badge>{step.optional && <Badge>optional</Badge>}{step.correction && <Badge tone="warn">correction</Badge>}</div>
                          <p className="mt-1 text-[10px] leading-relaxed text-ink-muted">{step.rationale}</p>
                          {step.command && <pre className="mt-1.5 overflow-x-auto rounded-md border border-line bg-[#0a0e11] px-2.5 py-1.5 font-mono text-[10px] text-accent/90">{step.command}</pre>}
                          <div className="mt-1 flex items-center gap-2 text-[9px] text-ink-faint"><span className="truncate font-mono">{step.cwd}</span><span>·</span><span className="flex items-center gap-0.5"><Clock3 size={9} /> {step.timeoutSecs}s</span></div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {selected.report && (
                <div className="card overflow-hidden">
                  <div className="flex items-center gap-2 border-b border-line px-4 py-2.5"><CheckCircle2 size={12} className={selected.status === 'completed' ? 'text-success' : 'text-warn'} /><h3 className="text-xs font-semibold">Final report</h3><Badge tone={statusTone(selected.status)}>{selected.status}</Badge></div>
                  <div className="max-h-[420px] overflow-y-auto p-4"><MarkdownView content={selected.report} /></div>
                </div>
              )}

              <div className="card overflow-hidden">
                <div className="border-b border-line px-4 py-2.5"><h3 className="text-xs font-semibold">Execution log</h3></div>
                <div className="max-h-[240px] overflow-y-auto p-2 font-mono text-[9px] leading-relaxed">
                  {logs.length === 0 ? <div className="p-2 text-ink-faint">No log entries yet.</div> : logs.map((entry) => (
                    <div key={entry.id} className="flex gap-2 rounded px-1.5 py-0.5 hover:bg-surface-hover/50"><span className="shrink-0 text-ink-faint">{new Date(entry.createdAt).toLocaleTimeString()}</span><span className={`w-9 shrink-0 ${entry.level === 'error' ? 'text-danger' : entry.level === 'warn' ? 'text-warn' : 'text-accent'}`}>{entry.level}</span><span className="min-w-0 whitespace-pre-wrap break-words text-ink-muted">{entry.message}</span></div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </section>
      </div>

      {showPlan && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px] animate-fade-in" onMouseDown={(e) => { if (e.target === e.currentTarget) setShowPlan(false); }}>
          <div className="w-full max-w-[520px] overflow-hidden rounded-xl border border-line-strong bg-surface shadow-pop animate-slide-up">
            <div className="flex items-center justify-between border-b border-line px-4 py-3"><div><h2 className="text-sm font-semibold">Generate Autopilot plan</h2><p className="mt-0.5 text-[10px] text-ink-faint">Planning only. No commands run until you approve.</p></div><button className="icon-btn" onClick={() => setShowPlan(false)}><X size={15} /></button></div>
            <div className="space-y-2.5 p-4">
              <div><label className="label">Task type</label><div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">{TASK_TYPES.map((type) => (<button key={type.id} onClick={() => setTaskType(type.id)} className={`rounded-lg border px-2.5 py-2 text-left ${taskType === type.id ? 'border-accent/40 bg-accent/5' : 'border-line bg-bg-subtle/40 hover:border-line-strong'}`}><div className="text-[10px] font-medium text-ink">{type.label}</div><div className="mt-0.5 text-[9px] text-ink-faint">{type.hint}</div></button>))}</div></div>
              {taskType === 'custom' && (<div><label className="label">Exact command</label><textarea className="input min-h-[70px] resize-y font-mono text-[10px]" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="e.g. npm run lint -- --max-warnings=0" spellCheck={false} /><p className="mt-1 text-[9px] text-warn">This exact string will run through PowerShell with the project directory as cwd.</p></div>)}
              <div><label className="label">Per-step timeout (seconds)</label><input type="number" className="input font-mono" min={30} max={1800} value={timeoutSecs} onChange={(e) => setTimeoutSecs(Number(e.target.value) || 600)} /><p className="mt-1 text-[9px] text-ink-faint">Allowed range 30–1800 seconds. Timed-out processes are terminated with their process tree.</p></div>
              {taskType !== 'custom' && <div className="rounded-lg border border-line bg-bg-subtle px-2.5 py-2 text-[9px] leading-relaxed text-ink-faint">Detected build: <span className="font-mono text-ink-muted">{project.metadata.buildCommand ?? 'none'}</span><br />Detected tests: <span className="font-mono text-ink-muted">{project.metadata.testCommand ?? 'none'}</span></div>}
            </div>
            <div className="flex justify-end gap-2 border-t border-line px-4 py-3"><button className="btn" onClick={() => setShowPlan(false)}>Cancel</button><button className="btn btn-primary" onClick={() => void createPlan()} disabled={creating || (taskType === 'custom' && !custom.trim())}>{creating ? <Spinner /> : <Bot size={12} />} Generate plan</button></div>
          </div>
        </div>
      )}
    </div>
  );
}
