import { create } from 'zustand';
import { api, ApiError, type Project } from '../lib/api';

export type ViewId =
  | 'dashboard' | 'projects' | 'project' | 'agents' | 'command' | 'resources'
  | 'releases' | 'knowledge' | 'autopilot' | 'settings';

export interface AppSettings {
  theme: string;
  startupView: string;
  scanDirectories: string[];
  defaultShell: string;
  defaultEditor: string;
  resourceRefreshMs: number;
  terminalScrollback: number;
  defaultAiProviderId: string;
  defaultAiModel: string;
  gitAuthorName: string;
  gitAuthorEmail: string;
  autopilotTimeoutSecs: number;
  logLevel: string;
  appLogsEnabled: boolean;
  sidebarCollapsed: boolean;
  closeToTray: boolean;
  lastBackupAt: string | null;
}

export const defaultSettings: AppSettings = {
  theme: 'dark',
  startupView: 'dashboard',
  scanDirectories: [],
  defaultShell: 'powershell.exe',
  defaultEditor: '',
  resourceRefreshMs: 2000,
  terminalScrollback: 5000,
  defaultAiProviderId: '',
  defaultAiModel: '',
  gitAuthorName: '',
  gitAuthorEmail: '',
  autopilotTimeoutSecs: 600,
  logLevel: 'info',
  appLogsEnabled: true,
  sidebarCollapsed: false,
  closeToTray: true,
  lastBackupAt: null,
};

export interface Toast { id: string; kind: 'success' | 'error' | 'info'; message: string }

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  action: () => void | Promise<void>;
}

interface AppState {
  view: ViewId;
  projectId: string | null;
  paletteOpen: boolean;
  sidebarCollapsed: boolean;
  projects: Project[];
  projectsLoaded: boolean;
  projectsLoading: boolean;
  settings: AppSettings;
  settingsLoaded: boolean;
  toasts: Toast[];
  confirmState: ConfirmOptions | null;
  confirmBusy: boolean;
  navigate: (view: ViewId) => void;
  openProject: (id: string) => void;
  setProjectId: (id: string | null) => void;
  setPaletteOpen: (open: boolean) => void;
  toggleSidebar: () => void;
  loadProjects: (force?: boolean) => Promise<void>;
  loadSettings: () => Promise<void>;
  saveSettings: (patch: Partial<AppSettings>) => Promise<void>;
  notify: (kind: Toast['kind'], message: string) => void;
  dismissToast: (id: string) => void;
  requestConfirm: (options: ConfirmOptions) => void;
  closeConfirm: () => void;
  runConfirm: () => Promise<void>;
}

function parseSettings(raw: Record<string, unknown>): AppSettings {
  const str = (key: string, fallback: string) => typeof raw[key] === 'string' ? raw[key] as string : fallback;
  const num = (key: string, fallback: number) => typeof raw[key] === 'number' && Number.isFinite(raw[key] as number) ? raw[key] as number : fallback;
  const bool = (key: string, fallback: boolean) => typeof raw[key] === 'boolean' ? raw[key] as boolean : fallback;
  const list = (key: string) => Array.isArray(raw[key]) ? (raw[key] as unknown[]).filter((v): v is string => typeof v === 'string') : [];
  return {
    theme: str('theme', 'dark'),
    startupView: str('startup_view', 'dashboard'),
    scanDirectories: list('scan_directories'),
    defaultShell: str('default_shell', 'powershell.exe'),
    defaultEditor: str('default_editor', ''),
    resourceRefreshMs: num('resource_refresh_ms', 2000),
    terminalScrollback: num('terminal_scrollback', 5000),
    defaultAiProviderId: str('default_ai_provider_id', ''),
    defaultAiModel: str('default_ai_model', ''),
    gitAuthorName: str('git_author_name', ''),
    gitAuthorEmail: str('git_author_email', ''),
    autopilotTimeoutSecs: num('autopilot_timeout_secs', 600),
    logLevel: str('log_level', 'info'),
    appLogsEnabled: bool('app_logs_enabled', true),
    sidebarCollapsed: bool('sidebar_collapsed', false),
    closeToTray: bool('close_to_tray', true),
    lastBackupAt: typeof raw.last_backup_at === 'string' ? raw.last_backup_at as string : null,
  };
}

export function settingsToRaw(settings: AppSettings): Record<string, unknown> {
  return {
    theme: settings.theme,
    startup_view: settings.startupView,
    scan_directories: settings.scanDirectories,
    default_shell: settings.defaultShell,
    default_editor: settings.defaultEditor,
    resource_refresh_ms: settings.resourceRefreshMs,
    terminal_scrollback: settings.terminalScrollback,
    default_ai_provider_id: settings.defaultAiProviderId,
    default_ai_model: settings.defaultAiModel,
    git_author_name: settings.gitAuthorName,
    git_author_email: settings.gitAuthorEmail,
    autopilot_timeout_secs: settings.autopilotTimeoutSecs,
    log_level: settings.logLevel,
    app_logs_enabled: settings.appLogsEnabled,
    sidebar_collapsed: settings.sidebarCollapsed,
    close_to_tray: settings.closeToTray,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof ApiError ? error.message : error instanceof Error ? error.message : 'Unexpected error';
}

export const useAppStore = create<AppState>((set, get) => ({
  view: 'dashboard',
  projectId: null,
  paletteOpen: false,
  sidebarCollapsed: false,
  projects: [],
  projectsLoaded: false,
  projectsLoading: false,
  settings: defaultSettings,
  settingsLoaded: false,
  toasts: [],
  confirmState: null,
  confirmBusy: false,

  navigate: (view) => set({ view, paletteOpen: false }),
  openProject: (id) => set({ projectId: id, view: 'project', paletteOpen: false }),
  setProjectId: (id) => set({ projectId: id }),
  setPaletteOpen: (open) => set({ paletteOpen: open }),

  toggleSidebar: () => {
    const sidebarCollapsed = !get().sidebarCollapsed;
    set({ sidebarCollapsed });
    set((state) => ({ settings: { ...state.settings, sidebarCollapsed } }));
    void api.setSettings({ sidebar_collapsed: sidebarCollapsed }).catch(() => undefined);
  },

  loadProjects: async (force = false) => {
    if (get().projectsLoading) return;
    if (get().projectsLoaded && !force) return;
    set({ projectsLoading: true });
    try {
      const projects = await api.listProjects();
      set({ projects, projectsLoaded: true });
      if (!get().projectId && projects.length > 0) set({ projectId: projects[0].id });
    } catch (error) {
      get().notify('error', errorMessage(error));
    } finally {
      set({ projectsLoading: false });
    }
  },

  loadSettings: async () => {
    try {
      const raw = await api.getSettings();
      const settings = parseSettings(raw);
      set({ settings, settingsLoaded: true, sidebarCollapsed: settings.sidebarCollapsed });
    } catch (error) {
      get().notify('error', errorMessage(error));
    }
  },

  saveSettings: async (patch) => {
    const next = { ...get().settings, ...patch };
    set({ settings: next, sidebarCollapsed: next.sidebarCollapsed });
    try {
      await api.setSettings(settingsToRaw(next));
      get().notify('success', 'Settings saved');
    } catch (error) {
      get().notify('error', errorMessage(error));
      throw error;
    }
  },

  notify: (kind, message) => {
    const id = crypto.randomUUID();
    set((state) => ({ toasts: [...state.toasts.slice(-3), { id, kind, message }] }));
    window.setTimeout(() => get().dismissToast(id), 5200);
  },
  dismissToast: (id) => set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),

  requestConfirm: (options) => set({ confirmState: options }),
  closeConfirm: () => set({ confirmState: null, confirmBusy: false }),
  runConfirm: async () => {
    const current = get().confirmState;
    if (!current) return;
    set({ confirmBusy: true });
    try {
      await current.action();
      set({ confirmState: null, confirmBusy: false });
    } catch (error) {
      get().notify('error', errorMessage(error));
      set({ confirmBusy: false });
    }
  },
}));
