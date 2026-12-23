import React from 'react';
import { SESSION_KEY } from '../store/usePlaneStore';

/**
 * Last line of defence when rendering throws (e.g. a damaged design in the stored session): instead of a
 * blank page on every reload, offer to drop only the working session. Saved designs are kept.
 */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error(error, info.componentStack);
  }

  private resetSession = () => {
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch {
      /* storage unavailable: a reload is all we can do */
    }
    window.location.reload();
  };

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="plan-lock-overlay" role="alert">
        <div className="plan-lock-panel">
          <div className="plan-lock-title">Terjadi kesalahan</div>
          <p className="plan-lock-text">
            Desain yang sedang terbuka tidak bisa ditampilkan. Reset sesi akan menutup desain ini; desain yang sudah
            disimpan tetap aman.
          </p>
          <div className="plan-lock-actions">
            <button type="button" className="btn" onClick={() => window.location.reload()}>
              Muat ulang
            </button>
            <button type="button" className="btn btn-primary" onClick={this.resetSession}>
              Reset sesi
            </button>
          </div>
        </div>
      </div>
    );
  }
}
