import { useEffect, useMemo, useState } from 'react';
import {
  Activity, ArrowDownUp, Cpu, HardDrive, MemoryStick, RefreshCw, Search, ShieldAlert,
  Skull, Timer,
} from 'lucide-react';
import { api, ApiError, type ProcessInfo } from '../lib/api';
import { formatBps, formatBytes, formatPercent, formatUptime } from '../lib/format';
import { useMonitorPolling } from '../lib/useMonitorPolling';
import { useMonitorStore } from '../stores/monitor';
import { useAppStore } from '../stores/app';
import { Badge, InlineError, Meter, PageHeader, Spinner } from '../components/ui';

type SortKey = 'cpu' | 'memory' | 'name' | 'pid';

function errorText(error: unknown): string {
  return error instanceof ApiError ? error.message : error instanceof Error ? error.message : 'Operation failed';
}

export function ResourcesPage() {
  const snapshot = useMonitorStore((s) => s.snapshot);
  const monitorError = useMonitorStore((s) => s.error);
  const settings = useAppStore((s) => s.settings);
  const notify = useAppStore((s) => s.notify);
  const confirm = useAppStore((s) => s.requestConfirm);
  const [processes, setProcesses] = useState<ProcessInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('cpu');
  const [killing, setKilling] = useState<number | null>(null);
  useMonitorPolling(Math.max(2000, settings.resourceRefreshMs));

  const loadProcesses = async () => {
    setLoading(true);
    try {
      setProcesses(await api.listProcesses());
      setError(null);
    } catch (err) { setError(errorText(err)); }
    finally { setLoading(false); }
  };

  useEffect(() => { void loadProcesses(); }, []);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = needle ? processes.filter((p) => p.name.toLowerCase().includes(needle) || String(p.pid).includes(needle) || (p.exe ?? '').toLowerCase().includes(needle)) : processes;
    return [...filtered].sort((a, b) => {
      if (sort === 'cpu') return b.cpuUsage - a.cpuUsage;
      if (sort === 'memory') return b.memoryBytes - a.memoryBytes;
      if (sort === 'pid') return a.pid - b.pid;
      return a.name.localeCompare(b.name);
    });
  }, [processes, query, sort]);

  const memoryPct = snapshot && snapshot.totalMemory > 0 ? (snapshot.usedMemory / snapshot.totalMemory) * 100 : 0;
  const swapPct = snapshot && snapshot.totalSwap > 0 ? (snapshot.usedSwap / snapshot.totalSwap) * 100 : 0;

  const kill = (process: ProcessInfo) => confirm({
    title: `End ${process.name}?`,
    message: `PID ${process.pid} will be terminated. Unsaved work in that process can be lost. Windows protected processes are refused by the backend.`,
    confirmLabel: 'End process', danger: true,
    action: async () => {
      setKilling(process.pid);
      try {
        const output = await api.killProcess(process.pid, true);
        notify('success', output || `${process.name} terminated`);
        await loadProcesses();
      } finally { setKilling(null); }
    },
  });

  return (
    <div className="page">
      <PageHeader
        eyebrow="System telemetry"
        title="Resources"
        description="CPU, memory, disks and processes sampled from this Windows machine. TagOS uses one lightweight sampling thread."
        actions={<button className="btn" onClick={() => void loadProcesses()} disabled={loading}>{loading ? <Spinner /> : <RefreshCw size={13} />} Refresh processes</button>}
      />

      {(error || monitorError) && <div className="mb-4"><InlineError message={error ?? monitorError ?? ''} onRetry={() => void loadProcesses()} /></div>}

      {!snapshot ? (
        <div className="card flex items-center justify-center gap-2 p-12 text-xs text-ink-muted"><Spinner /> Waiting for system telemetry…</div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
            <section className="card p-4">
              <div className="flex items-center justify-between"><div className="flex items-center gap-2 text-[11px] font-medium text-ink"><Cpu size={14} className="text-accent" /> Processor</div><span className="font-mono text-sm text-ink">{formatPercent(snapshot.cpuUsage)}</span></div>
              <div className="mt-2.5"><Meter value={snapshot.cpuUsage} tone={snapshot.cpuUsage > 90 ? 'danger' : snapshot.cpuUsage > 70 ? 'warn' : 'accent'} /></div>
              <div className="mt-2 truncate text-[10px] text-ink-faint">{snapshot.cpuName || 'Unknown CPU'}</div>
              <div className="mt-0.5 text-[10px] text-ink-faint">{snapshot.cpuCores} logical processors</div>
            </section>
            <section className="card p-4">
              <div className="flex items-center justify-between"><div className="flex items-center gap-2 text-[11px] font-medium text-ink"><MemoryStick size={14} className="text-accent" /> Memory</div><span className="font-mono text-sm text-ink">{formatPercent(memoryPct)}</span></div>
              <div className="mt-2.5"><Meter value={memoryPct} tone={memoryPct > 90 ? 'danger' : memoryPct > 78 ? 'warn' : 'accent'} /></div>
              <div className="mt-2 font-mono text-[10px] text-ink-faint">{formatBytes(snapshot.usedMemory)} used · {formatBytes(snapshot.totalMemory - snapshot.usedMemory)} available</div>
              <div className="mt-0.5 text-[10px] text-ink-faint">Swap {formatBytes(snapshot.usedSwap)} / {formatBytes(snapshot.totalSwap)} ({formatPercent(swapPct)})</div>
            </section>
            <section className="card p-4">
              <div className="flex items-center justify-between"><div className="flex items-center gap-2 text-[11px] font-medium text-ink"><Activity size={14} className="text-accent" /> Network</div><span className="mono text-[10px] text-ink-faint">{formatBps(snapshot.networkRxBps + snapshot.networkTxBps)}</span></div>
              <div className="mt-3 flex items-center justify-between text-[10px] text-ink-muted"><span className="flex items-center gap-1"><ArrowDownUp size={11} className="rotate-90 text-success" /> Download</span><span className="mono text-ink">{formatBps(snapshot.networkRxBps)}</span></div>
              <div className="mt-1.5 flex items-center justify-between text-[10px] text-ink-muted"><span className="flex items-center gap-1"><ArrowDownUp size={11} className="rotate-90 text-warn" /> Upload</span><span className="mono text-ink">{formatBps(snapshot.networkTxBps)}</span></div>
              <div className="mt-2 flex items-center justify-between border-t border-line pt-2 text-[10px] text-ink-faint"><span className="flex items-center gap-1"><Timer size={11} /> Uptime</span><span className="mono">{formatUptime(snapshot.uptimeSecs)}</span></div>
            </section>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
            {snapshot.disks.map((disk) => {
              const used = disk.totalBytes - disk.availableBytes;
              const pct = disk.totalBytes > 0 ? (used / disk.totalBytes) * 100 : 0;
              return (
                <section key={`${disk.mountPoint}-${disk.name}`} className="card p-3.5">
                  <div className="flex items-center justify-between"><span className="flex items-center gap-1.5 text-[10px] font-medium text-ink"><HardDrive size={12} className="text-ink-faint" /> {disk.mountPoint}</span>{disk.removable && <Badge>removable</Badge>}</div>
                  <div className="mt-2"><Meter value={pct} tone={pct > 92 ? 'danger' : pct > 82 ? 'warn' : 'accent'} /></div>
                  <div className="mt-1.5 flex items-center justify-between text-[9px] text-ink-faint"><span>{formatBytes(disk.availableBytes)} free</span><span>{formatBytes(disk.totalBytes)} total</span></div>
                </section>
              );
            })}
          </div>

          <section className="card mt-4 overflow-hidden">
            <div className="flex flex-wrap items-center gap-3 border-b border-line px-3.5 py-2.5">
              <div><h2 className="text-xs font-semibold">Processes</h2><p className="mt-0.5 text-[9px] text-ink-faint">{processes.length} visible · sampled on demand</p></div>
              <div className="relative ml-auto w-full max-w-[220px]">
                <Search size={11} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-ink-faint" />
                <input className="input h-7 pl-6 text-[10px]" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter process or PID…" />
              </div>
              <div className="flex items-center gap-1 text-[9px] text-ink-faint">
                {(['cpu', 'memory', 'name', 'pid'] as SortKey[]).map((key) => (
                  <button key={key} className={`rounded px-1.5 py-1 capitalize ${sort === key ? 'bg-surface-raised text-ink' : 'hover:text-ink-muted'}`} onClick={() => setSort(key)}>{key === 'memory' ? 'RAM' : key}</button>
                ))}
              </div>
            </div>
            <div className="max-h-[440px] overflow-auto">
              <table className="w-full min-w-[680px] border-collapse text-left">
                <thead className="sticky top-0 z-10 bg-surface text-[9px] uppercase tracking-[0.08em] text-ink-faint">
                  <tr className="border-b border-line">
                    <th className="px-3 py-2 font-medium">Process</th>
                    <th className="px-3 py-2 font-medium">PID</th>
                    <th className="px-3 py-2 text-right font-medium">CPU</th>
                    <th className="px-3 py-2 text-right font-medium">Memory</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/50">
                  {visible.length === 0 ? (
                    <tr><td colSpan={6} className="px-3 py-8 text-center text-[10px] text-ink-faint">{loading ? 'Reading process table…' : 'No processes match this filter.'}</td></tr>
                  ) : visible.map((process) => (
                    <tr key={process.pid} className="text-[10px] hover:bg-surface-hover/40">
                      <td className="max-w-[240px] px-3 py-1.5"><div className="truncate text-ink">{process.name}</div>{process.exe && <div className="truncate font-mono text-[9px] text-ink-faint">{process.exe}</div>}</td>
                      <td className="px-3 py-1.5 font-mono text-ink-faint">{process.pid}</td>
                      <td className={`px-3 py-1.5 text-right font-mono ${process.cpuUsage > 15 ? 'text-warn' : 'text-ink-muted'}`}>{process.cpuUsage.toFixed(1)}%</td>
                      <td className="px-3 py-1.5 text-right font-mono text-ink-muted">{formatBytes(process.memoryBytes)}</td>
                      <td className="px-3 py-1.5"><span className="badge text-[9px]">{process.status}</span></td>
                      <td className="px-3 py-1.5 text-right">
                        {process.protected ? (
                          <span className="inline-flex items-center gap-1 text-[9px] text-ink-faint" title="Protected system process"><ShieldAlert size={10} /> protected</span>
                        ) : (
                          <button className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[9px] text-ink-faint hover:bg-danger/10 hover:text-danger" disabled={killing === process.pid} onClick={() => kill(process)}>
                            {killing === process.pid ? <Spinner /> : <Skull size={10} />} End
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between border-t border-line px-3 py-2 text-[9px] text-ink-faint">
              <span>{snapshot.hostName} · {snapshot.osName} {snapshot.osVersion}</span>
              <span>Sampled every {Math.round(Math.max(2000, settings.resourceRefreshMs) / 1000)}s</span>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
