import { create } from 'zustand';
import { listen } from '@tauri-apps/api/event';
import {
  api,
  type TerminalExitEvent,
  type TerminalOutputEvent,
} from '../lib/api';

const BUFFER_LIMIT = 500_000;

export interface TerminalTab {
  id: string;
  title: string;
  cwd: string;
  shell: string;
  projectId: string | null;
  startedAt: string;
  running: boolean;
  buffer: string;
  lastCommand: string | null;
  isDevServer: boolean;
}

export interface TerminalDraft {
  [tabId: string]: string;
}

interface TerminalState {
  tabs: TerminalTab[];
  activeId: string | null;
  initialized: boolean;
  starting: boolean;
  drafts: TerminalDraft;
  init: () => Promise<void>;
  start: (options?: { projectId?: string | null; title?: string; cwd?: string | null; shell?: string | null }) => Promise<TerminalTab>;
  select: (id: string) => void;
  close: (id: string) => Promise<void>;
  run: (id: string, command: string) => Promise<void>;
  write: (id: string, data: string) => Promise<void>;
  kill: (id: string) => Promise<void>;
  clear: (id: string) => void;
  setDraft: (id: string, value: string) => void;
}

let listenersReady = false;

export const useTerminalStore = create<TerminalState>((set, get) => ({
  tabs: [],
  activeId: null,
  initialized: false,
  starting: false,
  drafts: {},

  init: async () => {
    if (get().initialized) return;
    set({ initialized: true });
    if (!listenersReady) {
      listenersReady = true;
      try {
        await Promise.all([
          listen<TerminalOutputEvent>('terminal://output', (event) => {
            const { sessionId, data } = event.payload;
            set((state) => ({
              tabs: state.tabs.map((tab) => tab.id === sessionId
                ? { ...tab, buffer: (tab.buffer + data).slice(-BUFFER_LIMIT) }
                : tab),
            }));
          }),
          listen<TerminalExitEvent>('terminal://exit', (event) => {
            const { sessionId } = event.payload;
            set((state) => ({
              tabs: state.tabs.map((tab) => tab.id === sessionId ? { ...tab, running: false } : tab),
            }));
          }),
        ]);
      } catch {
        listenersReady = false;
      }
    }
    try {
      const sessions = await api.listTerminals();
      if (sessions.length === 0) return;
      const tabs: TerminalTab[] = [];
      for (const session of sessions) {
        let buffer = '';
        try { buffer = await api.terminalBuffer(session.id, 200_000); } catch { /* session ended */ }
        tabs.push({
          id: session.id, title: session.title, cwd: session.cwd, shell: session.shell,
          projectId: session.projectId, startedAt: session.startedAt, running: session.running,
          buffer, lastCommand: session.lastCommand, isDevServer: session.isDevServer,
        });
      }
      set({ tabs, activeId: get().activeId ?? tabs[0]?.id ?? null });
    } catch {
      /* terminal listing is best-effort */
    }
  },

  start: async (options = {}) => {
    if (get().starting) throw new Error('A terminal is already starting');
    set({ starting: true });
    try {
      const result = await api.startTerminal(
        options.projectId ?? null,
        options.cwd ?? null,
        options.shell ?? null,
        options.title ?? null,
      );
      const tab: TerminalTab = {
        id: result.id, title: options.title ?? 'Terminal', cwd: result.cwd, shell: result.shell,
        projectId: options.projectId ?? null, startedAt: result.startedAt, running: true,
        buffer: '', lastCommand: null, isDevServer: false,
      };
      set((state) => ({ tabs: [...state.tabs, tab], activeId: tab.id }));
      return tab;
    } finally {
      set({ starting: false });
    }
  },

  select: (id) => set({ activeId: id }),

  close: async (id) => {
    try { await api.terminalKill(id); } catch { /* already gone */ }
    set((state) => {
      const tabs = state.tabs.filter((tab) => tab.id !== id);
      const activeId = state.activeId === id ? (tabs[tabs.length - 1]?.id ?? null) : state.activeId;
      return { tabs, activeId };
    });
  },

  run: async (id, command) => {
    const trimmed = command.trim();
    if (!trimmed) return;
    await api.terminalRunCommand(id, trimmed);
    set((state) => ({
      tabs: state.tabs.map((tab) => tab.id === id ? { ...tab, lastCommand: trimmed } : tab),
    }));
  },

  write: async (id, data) => { await api.terminalWrite(id, data); },
  kill: async (id) => {
    await api.terminalKill(id);
    set((state) => ({
      tabs: state.tabs.map((tab) => tab.id === id ? { ...tab, running: false } : tab),
    }));
  },
  clear: (id) => set((state) => ({
    tabs: state.tabs.map((tab) => tab.id === id ? { ...tab, buffer: '' } : tab),
  })),

  setDraft: (id, value) => set((state) => ({ drafts: { ...state.drafts, [id]: value } })),
}));
