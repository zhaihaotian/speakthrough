import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';

interface BoundaryProps {
  /** Shown instead of the children when rendering them throws. */
  fallback: ReactNode;
  children: ReactNode;
}

/**
 * Keeps one broken report (a saved record from an older build, a malformed model answer) from
 * taking the whole screen down: the buttons around it keep working.
 */
export class Boundary extends Component<BoundaryProps, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[report] could not render the report', error, info.componentStack);
  }

  override render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
