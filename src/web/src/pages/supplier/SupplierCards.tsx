import { Link } from 'react-router-dom';
import type { SupplierCapaSummary, SupplierInspectionSummary } from '../../api/types';
import { Pill } from '../../components';
import { useT, type MessageKey } from '../../i18n';
import { formatDate } from '../../lib/dates';
import { CapaPills } from '../capa/CapaCards';
import { RESULT_TONE } from '../inspect/labels';

/** Shared inspections as cards (My work, and the list on a phone). */
export function SupplierInspectionCards({ rows, caption, className }: { rows: SupplierInspectionSummary[]; caption: string; className?: string }) {
  const t = useT();
  return (
    <ul className={['inspection-cards', className].filter(Boolean).join(' ')} aria-label={caption}>
      {rows.map((x) => (
        <li key={x.id}>
          <Link to={`/inspections/${x.id}`} className="inspection-card">
            <span className="inspection-card__top">
              <strong>{x.number}</strong>
              {x.result !== 'None' ? (
                <Pill small tone={RESULT_TONE[x.result]}>
                  {t(`result.${x.result}` as MessageKey)}
                </Pill>
              ) : null}
              {x.defectCount > 0 ? (
                <Pill small tone="gray">
                  {t('inspect.defects')}: {x.defectCount}
                </Pill>
              ) : null}
            </span>
            <span>{[x.orderNo, [x.itemNo, x.itemName].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}</span>
            <span className="caption">
              {x.inspectionTypeName} · {x.siteName} · {t('portal.sharedAt', { date: formatDate(x.sharedAt) })}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Escalated CAPAs as cards. */
export function SupplierCapaCards({ rows, caption, className }: { rows: SupplierCapaSummary[]; caption: string; className?: string }) {
  const t = useT();
  return (
    <ul className={['inspection-cards', className].filter(Boolean).join(' ')} aria-label={caption}>
      {rows.map((x) => (
        <li key={x.id}>
          <Link to={`/capa/${x.id}`} className="inspection-card">
            <span className="inspection-card__top">
              <strong>{x.number}</strong>
              <CapaPills small capa={x} />
              {x.status === 'Open' || x.status === 'InProgress' ? (
                <Pill small tone={x.answered ? 'green' : 'amber'}>
                  {x.answered ? t('portal.answered') : t('portal.notAnswered')}
                </Pill>
              ) : null}
            </span>
            <span className="capa-card__title">{x.title}</span>
            <span className="caption">
              {[x.inspectionNumber, `${t('capa.due')} ${formatDate(x.dueDate)}`, x.actionsTotal > 0 ? t('capa.actionsOpen', { open: x.actionsOpen, total: x.actionsTotal }) : null, x.supplierReference].filter(Boolean).join(' · ')}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
