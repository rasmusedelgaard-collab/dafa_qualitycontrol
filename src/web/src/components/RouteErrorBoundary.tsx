import { Component, type ReactNode } from 'react';
import { useT } from '../i18n';
import { isChunkLoadError } from '../lib/lazyPage';
import { Button } from './Button';
import { Card } from './Card';
import { ErrorState } from './EmptyState';

interface Props {
  children: ReactNode;
}
interface State {
  error: unknown;
}

/**
 * Catches a page that failed to load or render, so the shell and the navigation stay usable.
 * Keyed on the path by the shell: moving to another page clears it.
 */
export class RouteErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return <RouteErrorFallback newVersion={isChunkLoadError(error)} onRetry={() => this.setState({ error: null })} />;
  }
}

/** What the boundary shows, in the user's language. */
function RouteErrorFallback({ newVersion, onRetry }: { newVersion: boolean; onRetry: () => void }) {
  const t = useT();
  if (newVersion) {
    return (
      <div className="page" style={{ paddingTop: 10 }}>
        <Card>
          <div className="empty" role="alert">
            <h2 className="h2">{t('error.newVersion')}</h2>
            <p className="secondary">{t('error.newVersionText')}</p>
            <Button onClick={() => window.location.reload()}>{t('error.reload')}</Button>
          </div>
        </Card>
      </div>
    );
  }
  return (
    <div className="page" style={{ paddingTop: 10 }}>
      <Card>
        <ErrorState title={t('error.pageFailed')} text={t('error.pageFailedText')} onRetry={onRetry} />
      </Card>
    </div>
  );
}
