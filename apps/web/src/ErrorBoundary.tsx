import { Component, type ReactNode } from "react";

export class ErrorBoundary extends Component<{ children: ReactNode; fallback?: ReactNode; onError?: (e: Error) => void }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error(error);
    this.props.onError?.(error);
  }
  render() {
    if (!this.state.error) return this.props.children;
    if (this.props.fallback !== undefined) return this.props.fallback;
    return (
      <div className="card boundary">
        <h2>Something went wrong</h2>
        <p className="muted">The page hit an unexpected error. Reload to try again.</p>
        <button style={{ marginTop: 14 }} onClick={() => location.reload()}>Reload</button>
      </div>
    );
  }
}
