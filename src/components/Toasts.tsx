import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useAppStore } from '../stores/app';

const ICONS = { success: CheckCircle2, error: AlertCircle, info: Info };
const TONES = {
  success: 'text-success border-success/25',
  error: 'text-danger border-danger/25',
  info: 'text-accent border-accent/25',
};

export function Toasts() {
  const toasts = useAppStore((s) => s.toasts);
  const dismiss = useAppStore((s) => s.dismissToast);
  if (toasts.length === 0) return null;
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2">
      {toasts.map((toast) => {
        const Icon = ICONS[toast.kind];
        return (
          <div
            key={toast.id}
            className={`pointer-events-auto flex items-start gap-2.5 rounded-lg border ${TONES[toast.kind]} bg-surface-raised px-3 py-2.5 shadow-pop animate-slide-up`}
          >
            <Icon size={14} className="mt-0.5 shrink-0" />
            <p className="flex-1 text-xs leading-relaxed text-ink">{toast.message}</p>
            <button onClick={() => dismiss(toast.id)} className="text-ink-faint hover:text-ink" aria-label="Dismiss">
              <X size={13} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
