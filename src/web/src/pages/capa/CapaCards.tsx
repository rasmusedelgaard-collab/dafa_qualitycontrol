import { Link } from 'react-router-dom';
import type { CapaListItem } from '../../api/types';
import { Pill } from '../../components';
import { useT, type MessageKey } from '../../i18n';
import { formatDate } from '../../lib/dates';
import { SEVERITY_TONE } from '../inspect/labels';
import { CAPA_STATUS_TONE } from './labels';

/** Status, severity and an overdue mark, as small pills. */
export function CapaPills({ capa, small }: { capa: Pick<CapaListItem, 'status' | 'severity' | 'overdue'>; small?: boolean }) {
  const t = useT();
  return (
    <>
      <Pill small={small} tone={CAPA_STATUS_TONE[capa.status]}>
        {t(`capaStatus.${capa.status}` as MessageKey)}
      </Pill>
      <Pill small={small} tone={SEVERITY_TONE[capa.severity]}>
        {t(`severity.${capa.severity}` as MessageKey)}
      </Pill>
      {capa.overdue ? (
        <Pill small={small} tone="red">
          {t('capa.overdue')}
        </Pill>
      ) : null}
    </>
  );
}

/** CAPAs as a list of cards: the register on a phone, and My work. */
export function CapaCards({ rows, caption, className }: { rows: CapaListItem[]; caption: string; className?: string }) {
  const t = useT();
  return (
    <ul className={['inspection-cards', className].filter(Boolean).join(' ')} aria-label={caption}>
      {rows.map((x) => (
        <li key={x.id}>
          <Link to={`/capa/${x.id}`} className="inspection-card">
            <span className="inspection-card__top">
              <strong>{x.number}</strong>
              <CapaPills small capa={x} />
            </span>
            <span className="capa-card__title">{x.title}</span>
            <span className="caption">
              {[x.siteCode, x.ownerName, `${t('capa.due')} ${formatDate(x.dueDate)}`, x.actionsTotal > 0 ? t('capa.actionsOpen', { open: x.actionsOpen, total: x.actionsTotal }) : null].filter(Boolean).join(' · ')}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
