import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';

interface State { error: Error | null }

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('TagOS UI error', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="grid h-full place-items-center bg-bg p-6">
        <div className="w-full max-w-[480px] rounded-xl border border-danger/30 bg-surface p-5 shadow-panel">
          <div className="flex items-center gap-2 text-danger"><AlertTriangle size={18} /><h1 className="text-sm font-semibold">The interface hit an unexpected error</h1></div>
          <p className="mt-2 text-[11px] leading-relaxed text-ink-muted">Your local data is untouched. Reload the interface to continue. If this repeats, check the application log in Settings → Logs.</p>
          <pre className="mt-3 max-h-[160px] overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-bg-subtle p-2.5 font-mono text-[10px] text-ink-faint">{this.state.error.message}</pre>
          <button className="btn btn-primary mt-3" onClick={() => window.location.reload()}>Reload TagOS</button>
        </div>
      </div>
    );
  }
}
