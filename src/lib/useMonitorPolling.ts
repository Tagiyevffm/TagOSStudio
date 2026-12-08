import { useEffect } from 'react';
import { useMonitorStore } from '../stores/monitor';

export function useMonitorPolling(intervalMs = 2000) {
  const refresh = useMonitorStore((s) => s.refresh);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, Math.max(1000, intervalMs));
    return () => window.clearInterval(timer);
  }, [refresh, intervalMs]);
}
