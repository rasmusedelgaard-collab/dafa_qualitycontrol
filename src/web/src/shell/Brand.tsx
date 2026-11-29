import { Icon } from '../components';
import { useT } from '../i18n';

/** App mark at the top of the menu and on the sign-in screen. */
export function BrandMark() {
  const t = useT();
  return (
    <>
      <span className="brand__mark" aria-hidden="true">
        <Icon name="check" size={18} />
      </span>
      <span className="stack">
        <span className="brand__name">{t('app.name')}</span>
        <span className="caption">{t('app.subtitle')}</span>
      </span>
    </>
  );
}
