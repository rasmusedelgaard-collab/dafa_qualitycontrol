import { Link } from 'react-router-dom';
import { Card, EmptyState } from '../components';
import { useT } from '../i18n';

export function NotFound() {
  const t = useT();
  return (
    <div className="page">
      <Card pad>
        <EmptyState icon="search" title={t('notFound.title')} text={t('notFound.text')} />
        <Link to="/" className="btn btn--secondary btn--md">
          {t('notFound.home')}
        </Link>
      </Card>
    </div>
  );
}
