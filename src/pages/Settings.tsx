import { useEffect, useState } from 'react';
import { open, save } from '@tauri-apps/plugin-dialog';
import {
  AlertTriangle, Check, Cpu, Database, FolderOpen, Github, Info, KeyRound, Pencil,
  Plus, RefreshCw, Save, ScrollText, ShieldCheck, Trash2, X,
} from 'lucide-react';
import {
  api, ApiError, type AiProvider, type AppInfo, type GithubTokenStatus, type LogsResult,
  type ProviderInput, type StorageInfo,
} from '../lib/api';
import { formatBytes, relativeTime } from '../lib/format';
import { useAppStore, type AppSettings } from '../stores/app';
import { useAiStore } from '../stores/ai';
import { Badge, InlineError, PageHeader, Spinner } from '../components/ui';

type SettingsTab = 'general' | 'providers' | 'git' | 'storage' | 'logs' | 'about';

const TABS: Array<{ id: SettingsTab; label: string; icon: typeof Cpu }> = [
  { id: 'general', label: 'General', icon: Cpu },
  { id: 'providers', label: 'AI providers', icon: KeyRound },
  { id: 'git', label: 'Git & GitHub', icon: Github },
  { id: 'storage', label: 'Storage & backup', icon: Database },
  { id: 'logs', label: 'Logs', icon: ScrollText },
  { id: 'about', label: 'About', icon: Info },
];

function errorText(error: unknown): string {
  return error instanceof ApiError ? error.message : error instanceof Error ? error.message : 'Operation failed';
}

export function SettingsPage() {
  const [tab, setTab] = useState<SettingsTab>('general');
  return (
    <div className="page">
      <PageHeader eyebrow="Configuration" title="Settings" description="Local configuration stored in SQLite. Credentials are kept separately in Windows Credential Manager." />
      <div className="flex flex-col gap-4 lg:flex-row">
        <nav className="flex shrink-0 gap-1 overflow-x-auto lg:w-[190px] lg:flex-col">
          {TABS.map((item) => (
            <button key={item.id} onClick={() => setTab(item.id)} className={`flex shrink-0 items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[11px] transition-colors ${tab === item.id ? 'bg-surface-raised text-ink' : 'text-ink-muted hover:bg-surface hover:text-ink'}`}>
              <item.icon size={13} className={tab === item.id ? 'text-accent' : 'text-ink-faint'} /> {item.label}
            </button>
          ))}
        </nav>
        <div className="min-w-0 flex-1">
          {tab === 'general' && <GeneralSettings />}
          {tab === 'providers' && <ProvidersSettings />}
          {tab === 'git' && <GithubSettings />}
          {tab === 'storage' && <StorageSettings />}
          {tab === 'logs' && <LogsSettings />}
          {tab === 'about' && <AboutSettings />}
        </div>
      </div>
    </div>
  );
}

function GeneralSettings() {
  const settings = useAppStore((s) => s.settings);
  const saveSettings = useAppStore((s) => s.saveSettings);
  const notify = useAppStore((s) => s.notify);
  const [form, setForm] = useState<AppSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [addingDir, setAddingDir] = useState(false);

  useEffect(() => { setForm(settings); }, [settings]);

  const patch = (value: Partial<AppSettings>) => setForm((current) => ({ ...current, ...value }));

  const addScanDir = async () => {
    setAddingDir(true);
    try {
      const folder = await open({ directory: true, multiple: false, title: 'Add a scan directory' });
      if (typeof folder === 'string' && !form.scanDirectories.includes(folder)) patch({ scanDirectories: [...form.scanDirectories, folder] });
    } catch (err) { notify('error', errorText(err)); }
    finally { setAddingDir(false); }
  };

  const submit = async () => {
    setSaving(true);
    try {
      await saveSettings({
        startupView: form.startupView,
        scanDirectories: form.scanDirectories,
        defaultShell: form.defaultShell,
        resourceRefreshMs: Math.min(30000, Math.max(1000, form.resourceRefreshMs)),
        autopilotTimeoutSecs: Math.min(1800, Math.max(30, form.autopilotTimeoutSecs)),
        defaultAiProviderId: form.defaultAiProviderId,
        defaultAiModel: form.defaultAiModel,
        gitAuthorName: form.gitAuthorName,
        gitAuthorEmail: form.gitAuthorEmail,
        logLevel: form.logLevel,
        closeToTray: form.closeToTray,
      });
    } catch { /* store already reported */ }
    finally { setSaving(false); }
  };

  return (
    <div className="space-y-3">
      <section className="card p-4">
        <h2 className="text-xs font-semibold">Workspace scanning</h2>
        <p className="mt-1 text-[10px] leading-relaxed text-ink-muted">Folders TagOS may scan for projects. Scans are bounded and only read manifests and Git metadata.</p>
        <div className="mt-3 space-y-1.5">
          {form.scanDirectories.length === 0 ? (
            <div className="rounded-lg border border-dashed border-line px-3 py-3 text-[10px] text-ink-faint">No scan directories configured. Add a folder to enable discovery.</div>
          ) : form.scanDirectories.map((dir) => (
            <div key={dir} className="flex items-center gap-2 rounded-lg border border-line bg-bg-subtle px-2.5 py-1.5"><FolderOpen size={11} className="shrink-0 text-ink-faint" /><span className="min-w-0 flex-1 truncate font-mono text-[10px] text-ink-muted">{dir}</span><button className="icon-btn h-6 w-6" onClick={() => patch({ scanDirectories: form.scanDirectories.filter((d) => d !== dir) })}><X size={10} /></button></div>
          ))}
        </div>
        <button className="btn btn-sm mt-2" onClick={() => void addScanDir()} disabled={addingDir}>{addingDir ? <Spinner /> : <Plus size={11} />} Add folder</button>
      </section>

      <section className="card p-4">
        <h2 className="text-xs font-semibold">Runtime</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div><label className="label">Default shell</label><input className="input font-mono" list="shell-options" value={form.defaultShell} onChange={(e) => patch({ defaultShell: e.target.value })} /><datalist id="shell-options"><option value="powershell.exe" /><option value="pwsh.exe" /><option value="cmd.exe" /></datalist><p className="mt-1 text-[9px] text-ink-faint">Used for new terminals. Existing sessions are unchanged.</p></div>
          <div><label className="label">Resource sampling interval</label><select className="input" value={form.resourceRefreshMs} onChange={(e) => patch({ resourceRefreshMs: Number(e.target.value) })}><option value={2000}>2 seconds</option><option value={3000}>3 seconds</option><option value={5000}>5 seconds</option><option value={10000}>10 seconds</option><option value={30000}>30 seconds</option></select></div>
          <div><label className="label">Startup view</label><select className="input" value={form.startupView} onChange={(e) => patch({ startupView: e.target.value })}><option value="dashboard">Dashboard</option><option value="projects">Projects</option><option value="agents">AI Agents</option><option value="command">Command Center</option><option value="resources">Resources</option><option value="releases">Releases</option><option value="knowledge">Knowledge</option><option value="autopilot">Autopilot</option></select></div>
          <div><label className="label">Log level</label><select className="input" value={form.logLevel} onChange={(e) => patch({ logLevel: e.target.value })}><option value="error">Error</option><option value="warn">Warn</option><option value="info">Info</option><option value="debug">Debug</option><option value="trace">Trace</option></select></div>
          <div><label className="label">Autopilot step timeout (seconds)</label><input type="number" className="input font-mono" min={30} max={1800} value={form.autopilotTimeoutSecs} onChange={(e) => patch({ autopilotTimeoutSecs: Number(e.target.value) || 600 })} /><p className="mt-1 text-[9px] text-ink-faint">Default for new plans. Each plan can override within 30–1800s.</p></div>
        </div>
      </section>

      <section className="card p-4">
        <h2 className="text-xs font-semibold">Window & background</h2>
        <label className="mt-3 flex items-start gap-2.5">
          <input
            type="checkbox"
            className="mt-0.5 h-3.5 w-3.5 accent-accent"
            checked={form.closeToTray}
            onChange={(event) => patch({ closeToTray: event.target.checked })}
          />
          <span>
            <span className="block text-[11px] text-ink">Keep running in the tray when the window is closed</span>
            <span className="mt-0.5 block text-[9px] leading-relaxed text-ink-faint">
              The X button hides TagOS instead of quitting, so terminals, Autopilot runs and AI streams keep going.
              Left-click the tray icon to reopen the window, or choose Quit TagOS Studio from its menu. Turn this off
              to make X exit immediately.
            </span>
          </span>
        </label>
      </section>

      <section className="card p-4">
        <h2 className="text-xs font-semibold">Git identity</h2>
        <p className="mt-1 text-[10px] leading-relaxed text-ink-muted">Used as commit author when set. Leave blank to use your global Git configuration.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div><label className="label">Author name</label><input className="input" value={form.gitAuthorName} onChange={(e) => patch({ gitAuthorName: e.target.value })} maxLength={120} placeholder="Your Name" /></div>
          <div><label className="label">Author email</label><input className="input" value={form.gitAuthorEmail} onChange={(e) => patch({ gitAuthorEmail: e.target.value })} maxLength={200} placeholder="you@example.com" /></div>
        </div>
      </section>

      <section className="card p-4">
        <h2 className="text-xs font-semibold">AI defaults</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div><label className="label">Default provider id</label><input className="input font-mono" value={form.defaultAiProviderId} onChange={(e) => patch({ defaultAiProviderId: e.target.value })} placeholder="provider id" /><p className="mt-1 text-[9px] text-ink-faint">Optional preference. Agents can always choose another provider.</p></div>
          <div><label className="label">Default model</label><input className="input font-mono" value={form.defaultAiModel} onChange={(e) => patch({ defaultAiModel: e.target.value })} placeholder="model id" /></div>
        </div>
      </section>

      <div className="flex justify-end"><button className="btn btn-primary" onClick={() => void submit()} disabled={saving}>{saving ? <Spinner /> : <Save size={12} />} Save settings</button></div>
    </div>
  );
}

const PRESETS = [
  { label: 'Ollama', kind: 'ollama', baseUrl: 'http://127.0.0.1:11434' },
  { label: 'LM Studio', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1234/v1' },
  { label: 'OpenAI', kind: 'openai', baseUrl: 'https://api.openai.com/v1' },
];

interface ProviderFormState { name: string; kind: string; baseUrl: string; defaultModel: string; enabled: boolean; apiKey: string; clearKey: boolean }

function ProvidersSettings() {
  const providers = useAiStore((s) => s.providers);
  const loadProviders = useAiStore((s) => s.loadProviders);
  const notify = useAppStore((s) => s.notify);
  const confirm = useAppStore((s) => s.requestConfirm);
  const [modal, setModal] = useState<AiProvider | 'new' | null>(null);
  const [form, setForm] = useState<ProviderFormState>({ name: '', kind: 'ollama', baseUrl: '', defaultModel: '', enabled: true, apiKey: '', clearKey: false });
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState<string | null>(null);
  const [revealKey, setRevealKey] = useState(false);

  useEffect(() => { void loadProviders(); }, [loadProviders]);

  const openNew = () => {
    setModal('new');
    setForm({ name: '', kind: 'ollama', baseUrl: '', defaultModel: '', enabled: true, apiKey: '', clearKey: false });
    setRevealKey(false);
  };

  const openEdit = (provider: AiProvider) => {
    setModal(provider);
    setForm({ name: provider.name, kind: provider.kind, baseUrl: provider.baseUrl, defaultModel: provider.defaultModel ?? '', enabled: provider.enabled, apiKey: '', clearKey: false });
    setRevealKey(false);
  };

  const submit = async () => {
    if (!form.name.trim()) return;
    setSaving(true);
    const input: ProviderInput = {
      name: form.name.trim(), kind: form.kind, baseUrl: form.baseUrl.trim(), defaultModel: form.defaultModel.trim() || null,
      enabled: form.enabled, apiKey: form.apiKey.trim() ? form.apiKey.trim() : null, clearKey: form.clearKey,
    };
    try {
      if (modal === 'new') await api.createProvider(input);
      else if (modal) await api.updateProvider(modal.id, input);
      await loadProviders();
      setModal(null);
      notify('success', 'Provider saved');
    } catch (err) { notify('error', errorText(err)); }
    finally { setSaving(false); }
  };

  const test = async (provider: AiProvider) => {
    setTesting(provider.id);
    try {
      const result = await api.testProvider(provider.id);
      notify('success', `${result.message}${result.models.length ? ` · ${result.models.length} models` : ''}`);
      await loadProviders();
    } catch (err) { notify('error', errorText(err)); }
    finally { setTesting(null); }
  };

  const refresh = async (provider: AiProvider) => {
    setRefreshing(provider.id);
    try {
      const models = await api.refreshModels(provider.id);
      notify('success', `${models.length} models cached for ${provider.name}`);
      await loadProviders();
    } catch (err) { notify('error', errorText(err)); }
    finally { setRefreshing(null); }
  };

  const remove = (provider: AiProvider) => confirm({
    title: 'Delete provider?',
    message: `${provider.name} and its stored API key will be deleted. Existing conversations remain, but this provider can no longer answer.`,
    confirmLabel: 'Delete provider', danger: true,
    action: async () => { await api.deleteProvider(provider.id, true); await loadProviders(); notify('success', 'Provider deleted'); },
  });

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div><h2 className="text-sm font-semibold">AI providers</h2><p className="mt-0.5 text-[10px] text-ink-faint">Ollama or any OpenAI-compatible API. Keys go to Windows Credential Manager, never SQLite.</p></div>
        <button className="btn btn-primary btn-sm" onClick={openNew}><Plus size={11} /> Add provider</button>
      </div>
      {providers.length === 0 ? (
        <div className="card px-4 py-10 text-center"><KeyRound size={20} className="mx-auto text-ink-faint" /><h3 className="mt-2 text-xs font-medium">No providers configured</h3><p className="mx-auto mt-1 max-w-[380px] text-[10px] leading-relaxed text-ink-faint">Add a local Ollama endpoint (usually http://127.0.0.1:11434) or an OpenAI-compatible base URL. Nothing is contacted until you test or chat.</p><button className="btn btn-sm mt-3" onClick={openNew}><Plus size={11} /> Add your first provider</button></div>
      ) : (
        <div className="space-y-2">
          {providers.map((provider) => (
            <section key={provider.id} className="card p-3.5">
              <div className="flex flex-wrap items-start gap-3">
                <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line bg-bg-subtle text-accent"><KeyRound size={14} /></div>
                <div className="min-w-0 flex-1"><div className="flex items-center gap-2"><span className="text-xs font-medium text-ink">{provider.name}</span><Badge tone={provider.enabled ? 'success' : 'neutral'} dot>{provider.enabled ? 'enabled' : 'disabled'}</Badge><Badge>{provider.kind}</Badge>{provider.hasKey ? <Badge tone="accent">key stored</Badge> : null}</div><div className="mt-0.5 truncate font-mono text-[10px] text-ink-faint">{provider.baseUrl}{provider.defaultModel ? ` · ${provider.defaultModel}` : ''}</div><div className="mt-1 text-[9px] text-ink-faint">{provider.lastStatus ? `${provider.lastStatus} · ${relativeTime(provider.lastCheckedAt)}` : 'Not tested yet'}</div></div>
                <div className="flex items-center gap-1">
                  <button className="btn btn-sm" onClick={() => void test(provider)} disabled={testing === provider.id}>{testing === provider.id ? <Spinner /> : <Check size={10} />} Test</button>
                  <button className="icon-btn h-7 w-7" title="Refresh models" onClick={() => void refresh(provider)} disabled={refreshing === provider.id}>{refreshing === provider.id ? <Spinner /> : <RefreshCw size={11} />}</button>
                  <button className="icon-btn h-7 w-7" title="Edit" onClick={() => openEdit(provider)}><Pencil size={11} /></button>
                  <button className="icon-btn h-7 w-7" title="Delete" onClick={() => remove(provider)}><Trash2 size={11} /></button>
                </div>
              </div>
            </section>
          ))}
        </div>
      )}
      <div className="rounded-lg border border-line bg-surface px-3 py-2 text-[9px] leading-relaxed text-ink-faint">Keys are written through the Windows credential store and are never returned to the frontend or written to logs. Models are not loaded or downloaded automatically.</div>

      {modal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px] animate-fade-in" onMouseDown={(e) => { if (e.target === e.currentTarget) setModal(null); }}>
          <div className="w-full max-w-[520px] overflow-hidden rounded-xl border border-line-strong bg-surface shadow-pop animate-slide-up">
            <div className="flex items-center justify-between border-b border-line px-4 py-3"><h2 className="text-sm font-semibold">{modal === 'new' ? 'Add AI provider' : 'Edit provider'}</h2><button className="icon-btn" onClick={() => setModal(null)}><X size={15} /></button></div>
            <div className="space-y-2.5 p-4">
              <div className="grid grid-cols-3 gap-1.5">
                {PRESETS.map((preset) => (
                  <button key={preset.label} type="button" className="rounded-lg border border-line bg-bg-subtle px-2 py-1.5 text-left text-[9px] text-ink-muted transition-colors hover:border-accent/40 hover:text-ink" onClick={() => setForm({ ...form, kind: preset.kind, baseUrl: preset.baseUrl, name: form.name || preset.label })}>
                    <div className="text-[10px] font-medium text-ink">{preset.label}</div>
                    <div className="mt-0.5 truncate font-mono text-[8px] text-ink-faint">{preset.baseUrl}</div>
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div><label className="label">Name</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Local Ollama" maxLength={80} /></div>
                <div><label className="label">Type</label><select className="input" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}><option value="ollama">Ollama</option><option value="openai">OpenAI</option><option value="openai-compatible">OpenAI-compatible</option><option value="custom">Custom</option></select></div>
              </div>
              <div><label className="label">Base URL</label><input className="input font-mono" value={form.baseUrl} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} placeholder={form.kind === 'ollama' ? 'http://127.0.0.1:11434' : 'https://api.example.com/v1'} spellCheck={false} /><p className="mt-1 text-[9px] text-ink-faint">Leave blank to use the default for this provider type.</p></div>
              <div><label className="label">Default model <span className="normal-case text-ink-faint">(optional)</span></label><input className="input font-mono" value={form.defaultModel} onChange={(e) => setForm({ ...form, defaultModel: e.target.value })} placeholder="llama3.1:8b" spellCheck={false} /></div>
              <div><label className="label">API key {modal !== 'new' && <span className="normal-case text-ink-faint">(leave blank to keep existing)</span>}</label><div className="relative"><input type={revealKey ? 'text' : 'password'} className="input pr-10 font-mono" value={form.apiKey} onChange={(e) => setForm({ ...form, apiKey: e.target.value, clearKey: false })} placeholder={modal !== 'new' && modal.hasKey ? '•••••••••••• stored' : 'Not required for local Ollama'} autoComplete="off" spellCheck={false} /><button className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded px-1.5 py-1 text-[9px] text-ink-faint hover:text-ink" onClick={() => setRevealKey((v) => !v)} type="button">{revealKey ? 'Hide' : 'Show'}</button></div></div>
              <label className="flex items-center gap-2 text-[10px] text-ink-muted"><input type="checkbox" className="accent-[#6fe3c1]" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} /> Enabled for new conversations</label>
              {modal !== 'new' && modal.hasKey && <label className="flex items-center gap-2 text-[10px] text-danger"><input type="checkbox" checked={form.clearKey} onChange={(e) => setForm({ ...form, clearKey: e.target.checked, apiKey: e.target.checked ? '' : form.apiKey })} /> Delete the stored API key</label>}
            </div>
            <div className="flex justify-end gap-2 border-t border-line px-4 py-3"><button className="btn" onClick={() => setModal(null)}>Cancel</button><button className="btn btn-primary" onClick={() => void submit()} disabled={saving || !form.name.trim()}>{saving ? <Spinner /> : <Save size={12} />} Save provider</button></div>
          </div>
        </div>
      )}
    </div>
  );
}

function GithubSettings() {
  const notify = useAppStore((s) => s.notify);
  const confirm = useAppStore((s) => s.requestConfirm);
  const [status, setStatus] = useState<GithubTokenStatus | null>(null);
  const [token, setToken] = useState('');
  const [saving, setSaving] = useState(false);
  const [reveal, setReveal] = useState(false);

  useEffect(() => { void api.githubTokenStatus().then(setStatus).catch((err) => notify('error', errorText(err))); }, [notify]);

  const saveToken = async () => {
    if (!token.trim()) return;
    setSaving(true);
    try {
      const result = await api.setGithubToken(token.trim());
      setStatus(result); setToken(''); setReveal(false);
      notify('success', 'GitHub token stored in Windows Credential Manager');
    } catch (err) { notify('error', errorText(err)); }
    finally { setSaving(false); }
  };

  const clearToken = () => confirm({
    title: 'Remove GitHub token?',
    message: 'The token will be deleted from Windows Credential Manager. Draft GitHub releases will stop working until a new token is added.',
    confirmLabel: 'Remove token', danger: true,
    action: async () => { const result = await api.clearGithubToken(true); setStatus(result); notify('success', 'GitHub token removed'); },
  });

  return (
    <div className="space-y-3">
      <section className="card p-4">
        <div className="flex items-start gap-3"><div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-line bg-bg-subtle text-ink"><Github size={16} /></div><div className="min-w-0 flex-1"><h2 className="text-xs font-semibold">GitHub draft releases</h2><p className="mt-1 text-[10px] leading-relaxed text-ink-muted">A classic personal access token with repository access is used only when you explicitly create a draft release. It is never included in Git commands.</p><div className="mt-2">{status ? <Badge tone={status.configured ? 'success' : 'neutral'} dot>{status.configured ? 'token stored' : 'no token'}</Badge> : <Spinner />}</div></div></div>
        <div className="mt-3"><label className="label">Personal access token</label><div className="flex gap-2"><div className="relative min-w-0 flex-1"><input type={reveal ? 'text' : 'password'} className="input pr-12 font-mono" value={token} onChange={(e) => setToken(e.target.value)} placeholder={status?.configured ? 'Enter a replacement token' : 'github_pat_…'} autoComplete="off" spellCheck={false} /><button type="button" className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded px-1.5 py-1 text-[9px] text-ink-faint hover:text-ink" onClick={() => setReveal((v) => !v)}>{reveal ? 'Hide' : 'Show'}</button></div><button className="btn btn-primary" onClick={() => void saveToken()} disabled={saving || !token.trim()}>{saving ? <Spinner /> : <Save size={12} />} Save token</button></div><p className="mt-1.5 text-[9px] leading-relaxed text-ink-faint">The token is passed to the Rust backend, written through the credential manager, and never echoed back. Minimal scope: contents read/write for release creation.</p></div>
        {status?.configured && <button className="btn btn-danger btn-sm mt-3" onClick={clearToken}><Trash2 size={11} /> Remove stored token</button>}
      </section>
      <section className="card p-4">
        <h2 className="text-xs font-semibold">Safety model</h2>
        <ul className="mt-2 space-y-1.5 text-[10px] leading-relaxed text-ink-muted">
          <li className="flex gap-2"><ShieldCheck size={12} className="mt-0.5 shrink-0 text-success" /> Git status and diffs are read-only until you explicitly commit or push.</li>
          <li className="flex gap-2"><ShieldCheck size={12} className="mt-0.5 shrink-0 text-success" /> Pushes and release creation require a separate confirmation dialog.</li>
          <li className="flex gap-2"><ShieldCheck size={12} className="mt-0.5 shrink-0 text-success" /> GitHub releases are created as drafts only. Publishing happens on GitHub.</li>
          <li className="flex gap-2"><ShieldCheck size={12} className="mt-0.5 shrink-0 text-success" /> The token is not used for cloning, pulling or authentication of other commands.</li>
        </ul>
      </section>
    </div>
  );
}

function StorageSettings() {
  const settings = useAppStore((s) => s.settings);
  const loadSettings = useAppStore((s) => s.loadSettings);
  const notify = useAppStore((s) => s.notify);
  const confirm = useAppStore((s) => s.requestConfirm);
  const [info, setInfo] = useState<StorageInfo | null>(null);
  const [lastBackup, setLastBackup] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadInfo = async () => {
    try { setInfo(await api.storageInfo()); }
    catch (err) { setError(errorText(err)); }
  };

  useEffect(() => { void loadInfo(); }, []);

  const backup = async (choosePath: boolean) => {
    setBusy('backup');
    try {
      let destination: string | null = null;
      if (choosePath) {
        const target = await save({ title: 'Save database backup', defaultPath: `tagos-backup-${new Date().toISOString().slice(0, 10)}.db`, filters: [{ name: 'SQLite database', extensions: ['db'] }] });
        if (typeof target !== 'string') return;
        destination = target;
      }
      const result = await api.createBackup(destination ?? undefined);
      setLastBackup(result.path);
      await loadSettings();
      notify('success', `Backup created (${formatBytes(result.bytes)})`);
      await loadInfo();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(null); }
  };

  const restore = async () => {
    const selected = await open({ title: 'Select a TagOS SQLite backup', multiple: false, filters: [{ name: 'SQLite database', extensions: ['db', 'sqlite', 'sqlite3'] }] });
    if (typeof selected !== 'string') return;
    confirm({
      title: 'Restore database on restart?',
      message: 'The selected backup will be validated and staged. Current data stays in place until TagOS restarts. A copy of the current database should exist before continuing.',
      confirmLabel: 'Stage restore', danger: true,
      action: async () => { const message = await api.restoreBackup(selected, true); notify('info', message); },
    });
  };

  const relocate = async () => {
    const folder = await open({ directory: true, multiple: false, title: 'Select a new TagOS data directory' });
    if (typeof folder !== 'string') return;
    confirm({
      title: 'Move application data?',
      message: `TagOS will copy its database and settings to ${folder}, switch the bootstrap file, and require a restart. The original data directory is left in place.`,
      confirmLabel: 'Move data', danger: true,
      action: async () => { const message = await api.relocateStorage(folder, true); notify('info', message); },
    });
  };

  return (
    <div className="space-y-3">
      {error && <InlineError message={error} onRetry={() => void loadInfo()} />}
      <section className="card p-4">
        <h2 className="text-xs font-semibold">Data location</h2>
        <div className="mt-3 space-y-2 text-[10px]">
          <div><div className="text-ink-faint">Data directory</div><div className="mt-0.5 break-all font-mono text-ink-muted">{info?.dataDir ?? '…'}</div></div>
          <div><div className="text-ink-faint">Database</div><div className="mt-0.5 break-all font-mono text-ink-muted">{info?.databasePath ?? '…'}</div></div>
          <div><div className="text-ink-faint">Disk free / total</div><div className="mt-0.5 font-mono text-ink-muted">{info ? `${formatBytes(info.freeBytes)} free · ${formatBytes(info.totalBytes)} total` : '…'}</div></div>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5"><button className="btn btn-sm" onClick={() => void api.openDataDir().catch((err) => notify('error', errorText(err)))}><FolderOpen size={11} /> Open data folder</button><button className="btn btn-sm" onClick={() => void relocate()} disabled={busy !== null}><Database size={11} /> Move data…</button></div>
      </section>

      <section className="card p-4">
        <h2 className="text-xs font-semibold">Backups</h2>
        <p className="mt-1 text-[10px] leading-relaxed text-ink-muted">Uses SQLite's online backup into a new file. A backup never overwrites an existing file.</p>
        <div className="mt-3 flex flex-wrap gap-1.5"><button className="btn btn-sm btn-primary" onClick={() => void backup(false)} disabled={busy !== null}>{busy === 'backup' ? <Spinner /> : <Save size={11} />} Create backup</button><button className="btn btn-sm" onClick={() => void backup(true)} disabled={busy !== null}>Save backup as…</button></div>
        {(lastBackup || settings.lastBackupAt) && <div className="mt-2 rounded-lg border border-line bg-bg-subtle px-2.5 py-2 text-[9px]"><div className="text-ink-faint">Last backup {settings.lastBackupAt ? relativeTime(settings.lastBackupAt) : ''}</div>{lastBackup && <div className="mt-0.5 break-all font-mono text-ink-muted">{lastBackup}</div>}</div>}
      </section>

      <section className="card border-warn/20 p-4">
        <h2 className="flex items-center gap-2 text-xs font-semibold text-warn"><AlertTriangle size={13} /> Restore</h2>
        <p className="mt-1 text-[10px] leading-relaxed text-ink-muted">Restore is staged and validated now, then applied on the next launch. The current database is not overwritten until restart.</p>
        <button className="btn btn-sm mt-3" onClick={() => void restore()} disabled={busy !== null}>Select backup to restore…</button>
      </section>

      <div className="text-[9px] leading-relaxed text-ink-faint">Sensitive values such as AI keys and the GitHub token are not part of database backups; Windows Credential Manager entries remain on this machine.</div>
    </div>
  );
}

function LogsSettings() {
  const notify = useAppStore((s) => s.notify);
  const [logs, setLogs] = useState<LogsResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try { setLogs(await api.getLogs(400)); setError(null); }
    catch (err) { setError(errorText(err)); }
    finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, []);

  return (
    <div className="space-y-3">
      {error && <InlineError message={error} onRetry={() => void load()} />}
      <section className="card overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-4 py-3"><div><h2 className="text-xs font-semibold">Application log</h2><p className="mt-0.5 break-all font-mono text-[9px] text-ink-faint">{logs?.path ?? '…'}</p></div><div className="flex gap-1.5"><button className="btn btn-sm" onClick={() => void load()} disabled={loading}>{loading ? <Spinner /> : <RefreshCw size={11} />} Refresh</button><button className="btn btn-sm" onClick={() => void navigator.clipboard.writeText(logs?.lines.join('\n') ?? '').then(() => notify('success', 'Log lines copied'))} disabled={!logs}><Save size={11} /> Copy</button></div></div>
        <pre className="max-h-[55vh] overflow-auto whitespace-pre-wrap break-all bg-[#0a0e11] p-3 font-mono text-[9px] leading-relaxed text-ink-muted">{logs?.lines.join('\n') || 'No log lines yet.'}</pre>
        <div className="border-t border-line px-4 py-2 text-[9px] text-ink-faint">Last {logs?.lines.length ?? 0} lines · never includes API keys or tokens.</div>
      </section>
    </div>
  );
}

function AboutSettings() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { void api.appInfo().then(setInfo).catch((err) => setError(errorText(err))); }, []);
  return (
    <div className="space-y-3">
      {error && <InlineError message={error} />}
      <section className="card p-4">
        <div className="flex items-center gap-3"><div className="grid h-10 w-10 place-items-center rounded-xl border border-accent/30 bg-accent/10 font-mono text-sm font-bold text-accent">T</div><div><h2 className="text-sm font-semibold">TagOS Studio</h2><p className="text-[10px] text-ink-faint">Personal developer command center · version {info?.version ?? '…'}</p></div></div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div><div className="text-[9px] uppercase tracking-[0.1em] text-ink-faint">Runtime</div><div className="mt-1 text-[10px] text-ink-muted">Tauri {info?.tauriVersion ?? '…'}<br />{info?.os ?? 'Windows'}</div></div>
          <div><div className="text-[9px] uppercase tracking-[0.1em] text-ink-faint">Data</div><div className="mt-1 break-all font-mono text-[9px] text-ink-muted">{info?.dataDir ?? '…'}</div></div>
          <div><div className="text-[9px] uppercase tracking-[0.1em] text-ink-faint">Database</div><div className="mt-1 break-all font-mono text-[9px] text-ink-muted">{info?.databasePath ?? '…'}</div></div>
          <div><div className="text-[9px] uppercase tracking-[0.1em] text-ink-faint">Log file</div><div className="mt-1 break-all font-mono text-[9px] text-ink-muted">{info?.logFile ?? '…'}</div></div>
        </div>
        <button className="btn btn-sm mt-4" onClick={() => void api.openDataDir().catch((err) => setError(errorText(err)))}><FolderOpen size={11} /> Open data folder</button>
      </section>
      <section className="card p-4">
        <h2 className="text-xs font-semibold">Privacy & storage</h2>
        <p className="mt-1 text-[10px] leading-relaxed text-ink-muted">All workspace data lives in local SQLite files. AI requests are sent only to endpoints you configure, using keys you provide. No telemetry, analytics or cloud sync is built into this application.</p>
        <div className="mt-2 flex items-center gap-1.5 text-[10px] text-success"><ShieldCheck size={12} /> Local-first by design</div>
      </section>
    </div>
  );
}
