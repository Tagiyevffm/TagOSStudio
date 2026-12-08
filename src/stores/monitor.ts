import { create } from 'zustand';
import { api, type SystemSnapshot } from '../lib/api';

interface MonitorState {
  snapshot: SystemSnapshot | null;
  history: SystemSnapshot[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

export const useMonitorStore = create<MonitorState>((set, get) => ({
  snapshot: null,
  history: [],
  loading: false,
  error: null,
  refresh: async () => {
    if (get().loading) return;
    set({ loading: true });
    try {
      const snapshot = await api.systemSnapshot();
      set((state) => ({
        snapshot,
        history: [...state.history.slice(-79), snapshot],
        loading: false,
        error: null,
      }));
    } catch (error) {
      set({ loading: false, error: error instanceof Error ? error.message : 'Monitoring unavailable' });
    }
  },
}));
