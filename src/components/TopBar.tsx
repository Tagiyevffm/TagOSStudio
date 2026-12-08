import { Command, Search } from 'lucide-react';
import { useAppStore, type ViewId } from '../stores/app';

const TITLES: Record<ViewId, string> = {
  dashboard: 'Dashboard',
  projects: 'Projects',
  project: 'Project',
  agents: 'AI Agents',
  command: 'Command Center',
  resources: 'Resources',
  releases: 'Releases',
  knowledge: 'Knowledge',
  autopilot: 'Autopilot',
  settings: 'Settings',
};

export function TopBar() {
  const view = useAppStore((s) => s.view);
  const projectId = useAppStore((s) => s.projectId);
  const projects = useAppStore((s) => s.projects);
  const setPaletteOpen = useAppStore((s) => s.setPaletteOpen);
  const project = projects.find((p) => p.id === projectId);
  const showProject = ['project', 'command', 'releases', 'knowledge', 'autopilot', 'agents'].includes(view) && project;

  return (
    <header className="flex h-[58px] shrink-0 items-center justify-between gap-4 border-b border-line bg-bg/80 px-5 backdrop-blur lg:px-7">
      <div className="flex min-w-0 items-center gap-2 text-xs">
        <span className="text-ink-faint">TagOS</span>
        <span className="text-ink-faint/50">/</span>
        <span className="font-medium text-ink">{TITLES[view]}</span>
        {showProject && (
          <>
            <span className="text-ink-faint/50">/</span>
            <span className="truncate text-ink-muted">{project?.name}</span>
          </>
        )}
      </div>
      <div className="flex items-center gap-2">
        <button
          onClick={() => setPaletteOpen(true)}
          className="flex h-8 items-center gap-2 rounded-lg border border-line bg-surface px-2.5 text-2xs text-ink-faint transition-colors hover:border-line-strong hover:text-ink-muted"
          aria-label="Open command palette"
        >
          <Search size={13} />
          <span className="hidden sm:inline">Jump to…</span>
          <span className="ml-1 hidden items-center gap-0.5 sm:flex">
            <kbd className="kbd">Ctrl</kbd>
            <kbd className="kbd">K</kbd>
          </span>
        </button>
        <div className="hidden items-center gap-1 rounded-md border border-line bg-surface px-2 py-1.5 text-[10px] text-ink-faint md:flex">
          <Command size={11} />
          <span>Local</span>
          <span className="h-1.5 w-1.5 rounded-full bg-accent" />
        </div>
      </div>
    </header>
  );
}
