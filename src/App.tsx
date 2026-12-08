import { useEffect, useState } from 'react';
import { Layout } from './components/Layout';
import { DashboardPage } from './pages/Dashboard';
import { ProjectsPage } from './pages/Projects';
import { ProjectDetailPage } from './pages/ProjectDetail';
import { AgentsPage } from './pages/Agents';
import { CommandCenterPage } from './pages/CommandCenter';
import { ResourcesPage } from './pages/Resources';
import { ReleasesPage } from './pages/Releases';
import { KnowledgePage } from './pages/Knowledge';
import { AutopilotPage } from './pages/Autopilot';
import { SettingsPage } from './pages/Settings';
import logo from './assets/logo.png';
import { Spinner } from './components/ui';
import { useAppStore, type ViewId } from './stores/app';
import { useTerminalStore } from './stores/terminal';

const STARTUP_VIEWS: ViewId[] = ['dashboard', 'projects', 'agents', 'command', 'resources', 'releases', 'knowledge', 'autopilot', 'settings'];

export default function App() {
  const view = useAppStore((s) => s.view);
  const loadSettings = useAppStore((s) => s.loadSettings);
  const loadProjects = useAppStore((s) => s.loadProjects);
  const navigate = useAppStore((s) => s.navigate);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const setPaletteOpen = useAppStore((s) => s.setPaletteOpen);
  const initTerminal = useTerminalStore((s) => s.init);
  const [ready, setReady] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await Promise.all([loadSettings(), loadProjects(), initTerminal()]);
      } catch (error) {
        if (!cancelled) setBootError(error instanceof Error ? error.message : 'Could not initialize the workspace');
      } finally {
        if (!cancelled) {
          const startup = useAppStore.getState().settings.startupView as ViewId;
          if (STARTUP_VIEWS.includes(startup)) navigate(startup);
          setReady(true);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [loadSettings, loadProjects, initTerminal, navigate]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen(!useAppStore.getState().paletteOpen);
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'b') {
        event.preventDefault();
        toggleSidebar();
      }
      if (event.key === 'Escape' && useAppStore.getState().paletteOpen) setPaletteOpen(false);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [setPaletteOpen, toggleSidebar]);

  if (!ready) {
    return (
      <div className="grid h-full place-items-center bg-bg">
        <div className="flex flex-col items-center">
          <div className="relative">
            <img src={logo} alt="TagOS Studio" className="h-12 w-12 rounded-2xl border border-accent/30 object-cover shadow-[0_0_40px_-10px_rgba(111,227,193,0.4)]" />
            <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full border-2 border-bg bg-accent animate-pulse-soft" />
          </div>
          <div className="mt-4 font-mono text-[9px] uppercase tracking-[0.24em] text-ink-faint">TagOS Studio</div>
          <div className="mt-3 flex items-center gap-2 text-[10px] text-ink-muted"><Spinner /> Starting local workspace…</div>
          {bootError && <div className="mt-3 max-w-[320px] text-center text-[10px] text-danger">{bootError}</div>}
        </div>
      </div>
    );
  }

  return (
    <Layout>
      <div key={view} className="animate-fade-in">
        {view === 'dashboard' && <DashboardPage />}
        {view === 'projects' && <ProjectsPage />}
        {view === 'project' && <ProjectDetailPage />}
        {view === 'agents' && <AgentsPage />}
        {view === 'command' && <CommandCenterPage />}
        {view === 'resources' && <ResourcesPage />}
        {view === 'releases' && <ReleasesPage />}
        {view === 'knowledge' && <KnowledgePage />}
        {view === 'autopilot' && <AutopilotPage />}
        {view === 'settings' && <SettingsPage />}
      </div>
    </Layout>
  );
}
