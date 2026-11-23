import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';

interface Props { children: ReactNode }
interface State { error: Error | null }

/** Last line of defence: a render crash shows a readable message instead of a blank page. */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[app] render error', error, info.componentStack);
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="app" role="alert">
        <div className="appbar"><div className="logo">Speak<span>through</span></div></div>
        <div style={{ padding: 24, maxWidth: 640 }}>
          <h2 style={{ marginTop: 0 }}>Something broke on this page</h2>
          <p className="muted">Your past sessions are saved on this device. Reloading usually fixes it.</p>
          <pre className="mono" style={{ whiteSpace: 'pre-wrap', fontSize: 12.5 }}>{error.message}</pre>
          <button className="btn primary" onClick={() => window.location.reload()}>Reload</button>
        </div>
      </div>
    );
  }
}
