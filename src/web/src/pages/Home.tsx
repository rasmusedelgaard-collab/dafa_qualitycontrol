import { Link } from 'react-router-dom';
import { permissions, useMe, useSites } from '../app/context';
import { Card, CardTitle, Icon } from '../components';
import { useT } from '../i18n';

/** My work: the start page for every user. Filled with inspections and tasks in later releases. */
export function Home() {
  const me = useMe();
  const sites = useSites();
  const t = useT();
  const perms = permissions(me);
  const firstName = me.name.split(' ')[0] ?? me.name;
  return (
    <div className="page">
      <header className="page-head page-head--stack">
        <h1 className="h1">{t('home.greeting', { name: firstName })}</h1>
        <p className="secondary">{t('home.intro')}</p>
      </header>
      <div className="tiles">
        {perms.canInspect ? (
          <Link to="/inspect/new" className="tile-link">
            <Card pad>
              <span className="tile" aria-hidden="true">
                <Icon name="scan" />
              </span>
              <CardTitle>{t('nav.newInspection')}</CardTitle>
            </Card>
          </Link>
        ) : null}
        <Link to="/inspections" className="tile-link">
          <Card pad>
            <span className="tile" aria-hidden="true">
              <Icon name="clipboard" />
            </span>
            <CardTitle>{t('nav.inspections')}</CardTitle>
          </Card>
        </Link>
      </div>
      <p className="caption">
        {t('common.sites')}: {sites.map((s) => s.name).join(', ') || t('common.none')}
      </p>
    </div>
  );
}
