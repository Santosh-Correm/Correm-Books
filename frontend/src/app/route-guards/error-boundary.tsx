import { Component, type ErrorInfo, type ReactNode } from 'react';
import { ErrorState } from '@/components/feedback/states';

interface Props {
  children: ReactNode;
  resetKey?: string;
}
interface State {
  error: Error | null;
  key: string | undefined;
}

/** Catches rendering errors in a page so the shell (navigation) keeps working. */
export class RouteErrorBoundary extends Component<Props, State> {
  override state: State = { error: null, key: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null;
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo) {
    // No console output in production code; the error is shown to the user with a retry.
  }

  override render() {
    if (this.state.error) {
      return (
        <div className="p-10">
          <ErrorState error={this.state.error} title="This page failed to load" onRetry={() => { this.setState({ error: null }); }} />
        </div>
      );
    }
    return this.props.children;
  }
}
