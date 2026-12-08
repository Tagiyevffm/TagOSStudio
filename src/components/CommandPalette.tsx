import { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, FolderKanban, Search } from 'lucide-react';
import { useAppStore, type ViewId } from '../stores/app';
import { NAV } from './Sidebar';

interface PaletteItem { key: string; label: string; hint: string; run: () => void; project?: boolean }

export function CommandPalette() {
  const open = useAppStore((s) => s.paletteOpen);
  const setOpen = useAppStore((s) => s.setPaletteOpen);
  const navigate = useAppStore((s) => s.navigate);
  const openProject = useAppStore((s) => s.openProject);
  const projects = useAppStore((s) => s.projects);
  const loadProjects = useAppStore((s) => s.loadProjects);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    window.setTimeout(() => inputRef.current?.focus(), 20);
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const nav: PaletteItem[] = NAV.map((item) => ({
      key: `nav-${item.id}`,
      label: item.label,
      hint: 'Navigate',
      run: () => { navigate(item.id as ViewId); setOpen(false); },
    }));
    const projectItems: PaletteItem[] = projects.map((project) => ({
      key: `project-${project.id}`,
      label: project.name,
      hint: project.path,
      project: true,
      run: () => openProject(project.id),
    }));
    projectItems.push({
      key: 'refresh-workspace',
      label: 'Refresh workspace',
      hint: 'Reload projects and settings',
      run: () => { void loadProjects(true); setOpen(false); },
    });
    return [...nav, ...projectItems];
  }, [projects, navigate, openProject, loadProjects, setOpen]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return items.slice(0, 12);
    return items
      .filter((item) => `${item.label} ${item.hint}`.toLowerCase().includes(needle))
      .slice(0, 12);
  }, [items, query]);

  useEffect(() => {
    if (active >= filtered.length) setActive(0);
  }, [filtered.length, active]);

  if (!open) return null;

  const runItem = (item: PaletteItem | undefined) => {
    if (!item) return;
    item.run();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 px-4 pt-[12vh] backdrop-blur-[2px] animate-fade-in"
      onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }}
    >
      <div className="w-full max-w-[560px] overflow-hidden rounded-xl border border-line-strong bg-surface shadow-pop animate-slide-up">
        <div className="flex items-center gap-2.5 border-b border-line px-4">
          <Search size={16} className="text-ink-faint" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => { setQuery(event.target.value); setActive(0); }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setOpen(false);
              if (event.key === 'ArrowDown') { event.preventDefault(); setActive((v) => Math.min(v + 1, filtered.length - 1)); }
              if (event.key === 'ArrowUp') { event.preventDefault(); setActive((v) => Math.max(v - 1, 0)); }
              if (event.key === 'Enter') { event.preventDefault(); runItem(filtered[active]); }
            }}
            placeholder="Jump to a module or project…"
            className="h-12 w-full bg-transparent text-sm text-ink outline-none placeholder:text-ink-faint"
            aria-label="Command palette search"
          />
          <kbd className="kbd">Esc</kbd>
        </div>
        <div className="max-h-[360px] overflow-y-auto p-1.5">
          {filtered.length === 0 && (
            <div className="px-3 py-8 text-center text-xs text-ink-faint">No matching destinations.</div>
          )}
          {filtered.map((item, index) => (
            <button
              key={item.key}
              onMouseEnter={() => setActive(index)}
              onClick={() => runItem(item)}
              className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors ${index === active ? 'bg-surface-hover' : ''}`}
            >
              <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-md border ${item.project ? 'border-line bg-surface' : 'border-accent/20 bg-accent/5 text-accent'}`}>
                {item.project ? <FolderKanban size={13} className="text-ink-muted" /> : <Search size={12} />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium text-ink">{item.label}</span>
                <span className="block truncate text-[10px] text-ink-faint">{item.hint}</span>
              </span>
              {index === active && <CornerDownLeft size={12} className="text-ink-faint" />}
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between border-t border-line px-3 py-2 text-[10px] text-ink-faint">
          <span className="flex items-center gap-2"><kbd className="kbd">↑</kbd><kbd className="kbd">↓</kbd> navigate</span>
          <span className="flex items-center gap-2"><kbd className="kbd">↵</kbd> open</span>
        </div>
      </div>
    </div>
  );
}
