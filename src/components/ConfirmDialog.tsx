import { useEffect } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { useAppStore } from '../stores/app';
import { Spinner } from './ui';

export function ConfirmDialog() {
  const options = useAppStore((s) => s.confirmState);
  const busy = useAppStore((s) => s.confirmBusy);
  const run = useAppStore((s) => s.runConfirm);
  const close = useAppStore((s) => s.closeConfirm);

  useEffect(() => {
    if (!options) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) close();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [options, busy, close]);

  if (!options) return null;

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 px-4 backdrop-blur-[2px] animate-fade-in">
      <div className="w-full max-w-[420px] overflow-hidden rounded-xl border border-line-strong bg-surface shadow-pop animate-slide-up" role="dialog" aria-modal="true">
        <div className="flex items-start justify-between gap-4 border-b border-line px-4 py-3">
          <div className="flex items-start gap-3">
            <div className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg border ${options.danger ? 'border-danger/30 bg-danger/10 text-danger' : 'border-accent/25 bg-accent/10 text-accent'}`}>
              <AlertTriangle size={15} />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-ink">{options.title}</h2>
              <p className="mt-1 text-xs leading-relaxed text-ink-muted">{options.message}</p>
            </div>
          </div>
          <button onClick={close} disabled={busy} className="text-ink-faint hover:text-ink disabled:opacity-40" aria-label="Close">
            <X size={15} />
          </button>
        </div>
        <div className="flex items-center justify-end gap-2 px-4 py-3">
          <button className="btn" onClick={close} disabled={busy}>Cancel</button>
          <button className={`btn ${options.danger ? 'btn-danger' : 'btn-primary'}`} onClick={() => void run()} disabled={busy}>
            {busy && <Spinner />}
            {options.confirmLabel ?? 'Confirm'}
          </button>
        </div>
      </div>
    </div>
  );
}
