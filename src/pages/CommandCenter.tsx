import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown, Circle, Columns2, Copy, Eraser, Grid2x2, LayoutPanelTop, Plus, Rows2, Square,
  Terminal as TerminalIcon, Trash2, X,
} from 'lucide-react';
import { api, ApiError, type CommandHistoryEntry, type SavedCommand } from '../lib/api';
import { relativeTime, shortPath } from '../lib/format';
import { useAppStore } from '../stores/app';
import { useTerminalStore, type TerminalTab } from '../stores/terminal';
import { ProjectSelect } from '../components/ProjectSelect';
import { Badge, EmptyState, PageHeader, Spinner } from '../components/ui';

function errorText(error: unknown): string {
  return error instanceof ApiError ? error.message : error instanceof Error ? error.message : 'Terminal operation failed';
}

type TerminalLayout = 'tabs' | 'columns' | 'rows' | 'grid';

const LAYOUTS: { id: TerminalLayout; label: string; icon: typeof LayoutPanelTop }[] = [
  { id: 'tabs', label: 'One terminal', icon: LayoutPanelTop },
  { id: 'columns', label: 'Two side by side', icon: Columns2 },
  { id: 'rows', label: 'Two stacked', icon: Rows2 },
  { id: 'grid', label: 'Four in a grid', icon: Grid2x2 },
];

function readLayout(): TerminalLayout {
  const stored = localStorage.getItem('tagos.terminal.layout');
  return stored === 'columns' || stored === 'rows' || stored === 'grid' ? stored : 'tabs';
}

export function CommandCenterPage() {
  const projects = useAppStore((s) => s.projects);
  const projectId = useAppStore((s) => s.projectId);
  const setProjectId = useAppStore((s) => s.setProjectId);
  const notify = useAppStore((s) => s.notify);
  const confirm = useAppStore((s) => s.requestConfirm);
  const tabs = useTerminalStore((s) => s.tabs);
  const activeId = useTerminalStore((s) => s.activeId);
  const starting = useTerminalStore((s) => s.starting);
  const start = useTerminalStore((s) => s.start);
  const select = useTerminalStore((s) => s.select);
  const close = useTerminalStore((s) => s.close);
  const run = useTerminalStore((s) => s.run);
  const [history, setHistory] = useState<CommandHistoryEntry[]>([]);
  const [layout, setLayout] = useState<TerminalLayout>(readLayout);
  const [saved, setSaved] = useState<SavedCommand[]>([]);
  const [showPin, setShowPin] = useState(false);
  const [pinLabel, setPinLabel] = useState('');
  const [pinCommand, setPinCommand] = useState('');
  const active = tabs.find((tab) => tab.id === activeId) ?? tabs[0] ?? null;

  const loadSidebar = async () => {
    const [recent, pins] = await Promise.allSettled([api.commandHistory(undefined, 20), api.listSavedCommands(undefined, 30)]);
    if (recent.status === 'fulfilled') setHistory(recent.value);
    if (pins.status === 'fulfilled') setSaved(pins.value);
  };

  useEffect(() => { void loadSidebar(); }, []);
  useEffect(() => { localStorage.setItem('tagos.terminal.layout', layout); }, [layout]);
  useEffect(() => { if (tabs.length > 0 && !activeId) select(tabs[0].id); }, [tabs, activeId, select]);

  const visibleTabs = useMemo(() => {
    if (!active) return [];
    if (layout === 'tabs') return [active];
    const count = layout === 'grid' ? 4 : 2;
    return [active, ...tabs.filter((tab) => tab.id !== active.id)].slice(0, count);
  }, [active, tabs, layout]);

  const startTerminal = async () => {
    try {
      await start({ projectId: projectId ?? null, title: projects.find((p) => p.id === projectId)?.name });
    } catch (err) { notify('error', errorText(err)); }
  };

  const closeTab = (id: string, running: boolean) => {
    if (running) {
      confirm({ title: 'Stop this terminal?', message: 'The running shell and any child processes will be terminated.', confirmLabel: 'Stop terminal', danger: true, action: async () => { await close(id); } });
    } else {
      void close(id);
    }
  };

  const savePin = async () => {
    if (!pinLabel.trim() || !pinCommand.trim()) return;
    try {
      await api.addSavedCommand(pinLabel.trim(), pinCommand.trim(), projectId ?? null);
      setSaved(await api.listSavedCommands(undefined, 30));
      setShowPin(false); setPinLabel(''); setPinCommand('');
      notify('success', 'Command saved');
    } catch (err) { notify('error', errorText(err)); }
  };

  const runSaved = async (item: SavedCommand) => {
    try {
      const existing = active?.running ? active : tabs.find((tab) => tab.running);
      const tab = existing ?? await start({ projectId: item.projectId ?? projectId ?? null, title: item.label });
      await run(tab.id, item.command);
      select(tab.id);
      void loadSidebar();
    } catch (err) { notify('error', errorText(err)); }
  };

  const projectName = useMemo(() => projects.find((p) => p.id === projectId)?.name, [projects, projectId]);

  return (
    <div className="flex h-[calc(100vh-58px)] flex-col px-5 py-4 lg:px-7">
      <div className="flex shrink-0 flex-wrap items-start justify-between gap-3 pb-3">
        <PageHeader
          eyebrow="Local terminal · ConPTY"
          title="Command Center"
          description="A real PowerShell session on this machine. Output is captured asynchronously; secrets stay out of logs."
        />
        <div className="flex items-center gap-2 pt-1">
          <ProjectSelect projects={projects} value={projectId} onChange={setProjectId} disabled={starting} />
          <button className="btn btn-primary" onClick={() => void startTerminal()} disabled={starting}>
            {starting ? <Spinner /> : <Plus size={13} />} New terminal
          </button>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1fr)_290px]">
        <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-line bg-[#0a0e11] shadow-panel">
          <div className="flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-line bg-surface px-1.5">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                onClick={() => select(tab.id)}
                className={`group flex h-7 shrink-0 items-center gap-2 rounded-md px-2 text-[10px] transition-colors ${tab.id === active?.id ? 'bg-bg text-ink' : 'text-ink-faint hover:bg-bg/50 hover:text-ink-muted'}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${tab.running ? 'bg-accent' : 'bg-ink-faint'}`} />
                <span className="max-w-[130px] truncate">{tab.title}</span>
                <span
                  role="button"
                  tabIndex={0}
                  aria-label={`Close ${tab.title}`}
                  className="rounded p-0.5 text-ink-faint opacity-0 hover:bg-surface-hover hover:text-ink group-hover:opacity-100"
                  onClick={(event) => { event.stopPropagation(); closeTab(tab.id, tab.running); }}
                  onKeyDown={(event) => { if (event.key === 'Enter') { event.stopPropagation(); closeTab(tab.id, tab.running); } }}
                >
                  <X size={10} />
                </span>
              </button>
            ))}
            <div className="ml-auto flex shrink-0 items-center gap-1 pl-1">
              <div className="flex items-center gap-0.5 rounded-md border border-line bg-bg-subtle p-0.5" role="group" aria-label="Terminal layout">
                {LAYOUTS.map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    className={`grid h-6 w-6 place-items-center rounded transition-colors ${layout === id ? 'bg-surface-raised text-accent' : 'text-ink-faint hover:text-ink'}`}
                    onClick={() => setLayout(id)}
                    title={label}
                    aria-label={label}
                    aria-pressed={layout === id}
                  >
                    <Icon size={11} />
                  </button>
                ))}
              </div>
              <button className="flex h-7 w-7 items-center justify-center rounded-md text-ink-faint hover:bg-surface-hover hover:text-ink" onClick={() => void startTerminal()} title="New terminal"><Plus size={12} /></button>
            </div>
          </div>

          {!active ? (
            <div className="flex flex-1 items-center justify-center p-5">
              <EmptyState
                icon={TerminalIcon}
                title="No terminal running"
                description="Start a PowerShell session in a project directory. Terminal processes are local and only run when you open them."
                action={<button className="btn btn-primary" onClick={() => void startTerminal()} disabled={starting}>{starting ? <Spinner /> : <Plus size={13} />} Start terminal</button>}
              />
            </div>
          ) : (
            <div
              className={
                layout === 'grid'
                  ? 'grid min-h-0 flex-1 grid-cols-2 grid-rows-2 gap-px bg-line/60'
                  : layout === 'columns'
                    ? 'grid min-h-0 flex-1 grid-cols-2 gap-px bg-line/60'
                    : layout === 'rows'
                      ? 'grid min-h-0 flex-1 grid-rows-2 gap-px bg-line/60'
                      : 'flex min-h-0 flex-1'
              }
            >
              {visibleTabs.map((tab) => (
                <TerminalPane
                  key={tab.id}
                  tab={tab}
                  compact={layout !== 'tabs'}
                  focused={tab.id === activeId}
                  history={history}
                  onFocus={() => select(tab.id)}
                  onRan={() => void loadSidebar()}
                  onSave={(value) => { setPinCommand(value); setPinLabel(''); setShowPin(true); }}
                  onError={(message) => notify('error', message)}
                />
              ))}
            </div>
          )}
        </section>

        <aside className="flex min-h-0 flex-col gap-3 overflow-y-auto">
          <section className="card p-3.5">
            <div className="mb-2 flex items-center justify-between"><h2 className="text-xs font-semibold">Project context</h2><span className="text-[9px] text-ink-faint">new tab</span></div>
            <div className="text-[11px] text-ink-muted">{projectName ?? 'Home directory'}</div>
            <div className="mt-1 truncate font-mono text-[9px] text-ink-faint">{active?.cwd ?? projects.find((p) => p.id === projectId)?.path ?? 'user profile'}</div>
            <div className="mt-2 flex flex-wrap gap-1">
              {active?.projectId && <Badge>project session</Badge>}
              {active?.isDevServer && <Badge tone="warn">dev server</Badge>}
              {active && <Badge tone={active.running ? 'success' : 'neutral'} dot>{active.running ? 'alive' : 'exited'}</Badge>}
            </div>
          </section>

          <section className="card overflow-hidden">
            <div className="flex items-center justify-between border-b border-line px-3.5 py-2.5">
              <h2 className="text-xs font-semibold">Saved commands</h2>
              <button className="text-[10px] text-ink-faint hover:text-ink" onClick={() => { setPinCommand(''); setPinLabel(''); setShowPin(true); }}>+ Add</button>
            </div>
            <div className="max-h-[210px] overflow-y-auto p-1.5">
              {saved.length === 0 ? <div className="px-2 py-4 text-center text-[10px] text-ink-faint">Pin a command for quick access.</div> : saved.map((item) => (
                <div key={item.id} className="group flex items-start gap-2 rounded-md px-2 py-1.5 hover:bg-surface-hover/60">
                  <button className="min-w-0 flex-1 text-left" onClick={() => void runSaved(item)}>
                    <div className="truncate text-[10px] text-ink">{item.label}</div>
                    <div className="truncate font-mono text-[9px] text-ink-faint">{item.command}</div>
                  </button>
                  <button className="text-ink-faint opacity-0 hover:text-danger group-hover:opacity-100" title="Delete" onClick={() => void api.deleteSavedCommand(item.id, true).then(async () => setSaved(await api.listSavedCommands(undefined, 30))).catch((err) => notify('error', errorText(err)))}><X size={10} /></button>
                </div>
              ))}
            </div>
          </section>

          <section className="card overflow-hidden">
            <div className="border-b border-line px-3.5 py-2.5"><h2 className="text-xs font-semibold">Command history</h2><p className="mt-0.5 text-[9px] text-ink-faint">Recorded in SQLite · newest first</p></div>
            <div className="max-h-[260px] overflow-y-auto p-1.5">
              {history.length === 0 ? <div className="px-2 py-4 text-center text-[10px] text-ink-faint">No commands recorded yet.</div> : history.map((item) => (
                <button key={item.id} className="block w-full truncate rounded-md px-2 py-1.5 text-left font-mono text-[9px] text-ink-muted hover:bg-surface-hover hover:text-ink" onClick={() => { useTerminalStore.getState().setDraft(active.id, item.command); document.getElementById(`terminal-input-${active.id}`)?.focus(); }} title={`${item.command}\n${relativeTime(item.startedAt)}`}>
                  {item.command}
                </button>
              ))}
            </div>
          </section>

          <div className="px-1 text-[9px] leading-relaxed text-ink-faint">
            Commands execute with the same Windows user as TagOS. Output is capped at 500 KB per terminal to keep memory flat.
          </div>
        </aside>
      </div>

      {showPin && (
        <div className="fixed inset-0 z-40 grid place-items-center bg-black/60 p-4 backdrop-blur-[2px] animate-fade-in" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowPin(false); }}>
          <div className="w-full max-w-[420px] rounded-xl border border-line-strong bg-surface p-4 shadow-pop animate-slide-up">
            <h2 className="text-sm font-semibold">Pin a command</h2>
            <p className="mt-1 text-[10px] text-ink-faint">Saved commands can be run from the Command Center or a project.</p>
            <div className="mt-3 space-y-2">
              <div><label className="label">Label</label><input className="input" value={pinLabel} onChange={(e) => setPinLabel(e.target.value)} placeholder="e.g. Run tests" maxLength={80} /></div>
              <div><label className="label">Command</label><input className="input font-mono" value={pinCommand} onChange={(e) => setPinCommand(e.target.value)} placeholder="npm test" maxLength={4000} /></div>
            </div>
            <div className="mt-3 flex justify-end gap-2"><button className="btn" onClick={() => setShowPin(false)}>Cancel</button><button className="btn btn-primary" onClick={() => void savePin()} disabled={!pinLabel.trim() || !pinCommand.trim()}>Save command</button></div>
          </div>
        </div>
      )}
    </div>
  );
}
interface TerminalPaneProps {
  tab: TerminalTab;
  compact: boolean;
  focused: boolean;
  history: CommandHistoryEntry[];
  onFocus: () => void;
  onRan: () => void;
  onSave: (command: string) => void;
  onError: (message: string) => void;
}

function TerminalPane({ tab, compact, focused, history, onFocus, onRan, onSave, onError }: TerminalPaneProps) {
  const run = useTerminalStore((s) => s.run);
  const write = useTerminalStore((s) => s.write);
  const kill = useTerminalStore((s) => s.kill);
  const clear = useTerminalStore((s) => s.clear);
  const draft = useTerminalStore((s) => s.drafts[tab.id] ?? '');
  const setDraft = useTerminalStore((s) => s.setDraft);
  const [busy, setBusy] = useState(false);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [autoScroll, setAutoScroll] = useState(true);
  const outputRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (autoScroll && outputRef.current) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }
  }, [tab.buffer, autoScroll]);

  const submit = async () => {
    const value = draft.trim();
    if (!value || busy) return;
    if (!tab.running) { onError('This terminal has exited. Start a new terminal.'); return; }
    setBusy(true);
    setDraft(tab.id, '');
    setHistoryIndex(-1);
    try {
      await run(tab.id, value);
      window.setTimeout(onRan, 300);
    } catch (err) {
      onError(errorText(err));
      setDraft(tab.id, value);
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  };

  const handleHistory = (direction: -1 | 1) => {
    const commands = history.map((item) => item.command);
    if (commands.length === 0) return;
    let next = historyIndex + (direction === -1 ? 1 : -1);
    if (next < -1) next = -1;
    if (next >= commands.length) next = commands.length - 1;
    setHistoryIndex(next);
    setDraft(tab.id, next === -1 ? '' : commands[next]);
  };

  return (
    <div
      className={`relative flex min-h-0 min-w-0 flex-col overflow-hidden bg-[#0a0e11] ${focused && compact ? 'ring-1 ring-inset ring-accent/30' : ''}`}
      onMouseDown={onFocus}
    >
      <div className={`flex shrink-0 items-center gap-2 border-b border-line/70 bg-bg/40 px-2.5 text-[10px] text-ink-faint ${compact ? 'h-7' : 'py-1.5'}`}>
        <span className="flex items-center gap-1.5"><Circle size={7} className={tab.running ? 'fill-accent text-accent' : 'fill-ink-faint text-ink-faint'} />{tab.running ? 'running' : 'exited'}</span>
        <span className="text-line-strong">|</span>
        {compact && <span className="max-w-[110px] truncate text-ink-muted">{tab.title}</span>}
        <span className="min-w-0 flex-1 truncate font-mono">{shortPath(tab.cwd, compact ? 34 : 58)}</span>
        <span className="flex shrink-0 items-center gap-0.5">
          {compact ? (
            <>
              <button className="icon-btn h-6 w-6" title="Send Ctrl+C" onClick={() => void write(tab.id, '\u0003').catch((err) => onError(errorText(err)))} disabled={!tab.running}><Square size={9} /></button>
              <button className="icon-btn h-6 w-6" title="Clear local output" onClick={() => clear(tab.id)}><Eraser size={9} /></button>
              <button className="icon-btn h-6 w-6" title="Kill terminal" onClick={() => void kill(tab.id).catch((err) => onError(errorText(err)))} disabled={!tab.running}><Trash2 size={9} /></button>
            </>
          ) : (
            <>
              <button className="btn btn-sm btn-ghost" onClick={() => void write(tab.id, '\u0003').catch((err) => onError(errorText(err)))} disabled={!tab.running} title="Send Ctrl+C"><Square size={10} /> Ctrl+C</button>
              <button className="btn btn-sm btn-ghost" onClick={() => clear(tab.id)} title="Clear local output">Clear</button>
              <button className="btn btn-sm btn-ghost" onClick={() => void kill(tab.id).catch((err) => onError(errorText(err)))} disabled={!tab.running} title="Kill terminal"><Trash2 size={10} /> Kill</button>
            </>
          )}
        </span>
      </div>
      <div
        ref={outputRef}
        className="terminal-scroll min-h-0 flex-1 px-3 py-2.5"
        onScroll={(event) => {
          const el = event.currentTarget;
          setAutoScroll(el.scrollHeight - el.scrollTop - el.clientHeight < 40);
        }}
        onClick={() => inputRef.current?.focus()}
      >
        {tab.buffer ? (
          <div className="terminal-output">{tab.buffer}</div>
        ) : (
          <div className="font-mono text-[11px] text-ink-faint">Terminal ready. Type a command below.</div>
        )}
      </div>
      {!autoScroll && (
        <button className="absolute bottom-20 right-3 z-10 flex items-center gap-1 rounded-full border border-line-strong bg-surface-raised px-2.5 py-1 text-[10px] text-ink-muted shadow-pop" onClick={() => { setAutoScroll(true); if (outputRef.current) outputRef.current.scrollTop = outputRef.current.scrollHeight; }}><ArrowDown size={10} /> Latest</button>
      )}
      <div className="flex shrink-0 items-center gap-2 border-t border-line bg-surface px-3 py-2">
        <span className="font-mono text-[12px] text-accent">›</span>
        <input
          ref={inputRef}
          id={`terminal-input-${tab.id}`}
          className="min-w-0 flex-1 bg-transparent font-mono text-[11px] text-ink outline-none placeholder:text-ink-faint disabled:opacity-50"
          value={draft}
          onChange={(event) => { setDraft(tab.id, event.target.value); setHistoryIndex(-1); }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') { event.preventDefault(); void submit(); }
            if (event.key === 'ArrowUp') { event.preventDefault(); handleHistory(-1); }
            if (event.key === 'ArrowDown') { event.preventDefault(); handleHistory(1); }
          }}
          placeholder={tab.running ? 'Enter a command…' : 'Terminal has exited'}
          disabled={!tab.running || busy}
          spellCheck={false}
          autoComplete="off"
        />
        <button className="icon-btn h-7 w-7" title="Save command" onClick={() => onSave(draft)} disabled={!draft.trim()}><Copy size={12} /></button>
        <button className="btn btn-primary btn-sm" onClick={() => void submit()} disabled={!draft.trim() || busy || !tab.running}>{busy ? <Spinner /> : 'Run'}</button>
      </div>
    </div>
  );
}
