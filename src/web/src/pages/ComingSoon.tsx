import { Card, EmptyState } from '../components';
import { useT, type MessageKey } from '../i18n';

/** Placeholder for an area that is still being built (see docs/STATUS.md). */
export function ComingSoon({ area }: { area: MessageKey }) {
  const t = useT();
  return (
    <div className="page">
      <header className="page-head page-head--stack">
        <h1 className="h1">{t(area)}</h1>
      </header>
      <Card pad>
        <EmptyState icon="wrench" title={t('comingSoon.title')} text={t('comingSoon.text')} />
      </Card>
    </div>
  );
}
