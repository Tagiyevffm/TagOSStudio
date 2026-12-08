import {
  Activity, Bot, BookOpen, ChevronLeft, FolderKanban, LayoutDashboard,
  Rocket, Settings2, Sparkles, SquareTerminal, ShieldCheck,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import logo from '../assets/logo.png';
import { useAppStore, type ViewId } from '../stores/app';

interface NavItem { id: ViewId; label: string; icon: LucideIcon; group: string }

const NAV: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, group: 'Workspace' },
  { id: 'projects', label: 'Projects', icon: FolderKanban, group: 'Workspace' },
  { id: 'agents', label: 'AI Agents', icon: Sparkles, group: 'Intelligence' },
  { id: 'knowledge', label: 'Knowledge', icon: BookOpen, group: 'Intelligence' },
  { id: 'autopilot', label: 'Autopilot', icon: Bot, group: 'Intelligence' },
  { id: 'command', label: 'Command Center', icon: SquareTerminal, group: 'Delivery' },
  { id: 'releases', label: 'Releases', icon: Rocket, group: 'Delivery' },
  { id: 'resources', label: 'Resources', icon: Activity, group: 'System' },
  { id: 'settings', label: 'Settings', icon: Settings2, group: 'System' },
];

const GROUP_ORDER = ['Workspace', 'Intelligence', 'Delivery', 'System'];

export function Sidebar() {
  const view = useAppStore((s) => s.view);
  const collapsed = useAppStore((s) => s.sidebarCollapsed);
  const navigate = useAppStore((s) => s.navigate);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);

  return (
    <aside
      className={`relative z-20 flex h-full shrink-0 flex-col border-r border-line bg-bg-subtle transition-[width] duration-200 ${collapsed ? 'w-[64px]' : 'w-[218px]'}`}
    >
      <div className={`flex h-[58px] items-center border-b border-line ${collapsed ? 'justify-center px-2' : 'px-4'}`}>
        <div className="flex items-center gap-2.5 overflow-hidden">
          <img src={logo} alt="TagOS Studio" className="h-7 w-7 shrink-0 rounded-lg border border-accent/30 object-cover" />
          {!collapsed && (
            <div className="min-w-0 leading-tight">
              <div className="truncate text-[13px] font-semibold tracking-tight text-ink">TagOS Studio</div>
              <div className="mt-0.5 font-mono text-[9px] uppercase tracking-[0.17em] text-ink-faint">Command center</div>
            </div>
          )}
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-2 py-3">
        {GROUP_ORDER.map((group) => {
          const items = NAV.filter((item) => item.group === group);
          return (
            <div key={group} className="mb-4 last:mb-0">
              {!collapsed && <div className="mb-1.5 px-2 text-[9px] font-semibold uppercase tracking-[0.18em] text-ink-faint/80">{group}</div>}
              <div className="space-y-0.5">
                {items.map((item) => {
                  const active = view === item.id || (item.id === 'projects' && view === 'project');
                  return (
                    <button
                      key={item.id}
                      title={collapsed ? item.label : undefined}
                      aria-current={active ? 'page' : undefined}
                      onClick={() => navigate(item.id)}
                      className={`group relative flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                        active
                          ? 'bg-surface-raised font-medium text-ink'
                          : 'text-ink-muted hover:bg-surface hover:text-ink'
                      } ${collapsed ? 'justify-center px-0' : ''}`}
                    >
                      {active && !collapsed && <span className="absolute left-0 top-1/2 h-4 w-0.5 -translate-y-1/2 rounded-r bg-accent" />}
                      <item.icon size={15} className={active ? 'text-accent' : 'text-ink-faint group-hover:text-ink-muted'} />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      <div className="border-t border-line p-2">
        {!collapsed ? (
          <div className="mb-2 rounded-lg border border-line bg-surface/70 px-2.5 py-2">
            <div className="flex items-center gap-1.5 text-[10px] font-medium text-ink-muted">
              <ShieldCheck size={12} className="text-accent" />
              Local-first workspace
            </div>
            <div className="mt-1 text-[10px] leading-relaxed text-ink-faint">SQLite on this machine. No cloud sync.</div>
          </div>
        ) : null}
        <button
          onClick={toggleSidebar}
          className={`icon-btn w-full ${collapsed ? 'mx-auto' : ''}`}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          <ChevronLeft size={14} className={`transition-transform ${collapsed ? 'rotate-180' : ''}`} />
        </button>
      </div>
    </aside>
  );
}

export { NAV };
