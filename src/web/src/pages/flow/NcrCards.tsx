import { Link } from 'react-router-dom';
import type { NcrListItem } from '../../api/types';
import { Pill } from '../../components';
import { useT, type MessageKey } from '../../i18n';
import { formatNumber } from '../../lib/displayFormat';
import { NCR_STATUS_TONE } from './labels';

/** NCR status, disposition and "your recommendation" as small pills. */
export function NcrPills({ ncr, small }: { ncr: Pick<NcrListItem, 'status' | 'disposition'> & { waitingForMe?: boolean }; small?: boolean }) {
  const t = useT();
  return (
    <>
      <Pill small={small} tone={NCR_STATUS_TONE[ncr.status]}>
        {t(`ncr.status.${ncr.status}` as MessageKey)}
      </Pill>
      {ncr.disposition ? (
        <Pill small={small} tone="blue">
          {t(`disposition.${ncr.disposition}` as MessageKey)}
        </Pill>
      ) : null}
      {ncr.waitingForMe ? (
        <Pill small={small} tone="amber">
          {t('ncr.yourTurn')}
        </Pill>
      ) : null}
    </>
  );
}

/** NCRs as cards: the register on a phone and My work. */
export function NcrCards({ rows, caption, className }: { rows: NcrListItem[]; caption: string; className?: string }) {
  const t = useT();
  return (
    <ul className={['inspection-cards', className].filter(Boolean).join(' ')} aria-label={caption}>
      {rows.map((x) => (
        <li key={x.id}>
          <Link to={`/ncr/${x.id}`} className="inspection-card">
            <span className="inspection-card__top">
              <strong>{x.number}</strong>
              <NcrPills small ncr={x} />
            </span>
            <span className="capa-card__title">{[x.itemNo, x.itemName].filter(Boolean).join(' ')}</span>
            <span className="caption">
              {[x.siteCode, `${formatNumber(x.quantity, 2)} ${x.unit}`, x.location, t('ncr.daysHeld', { n: x.daysHeld })].filter(Boolean).join(' · ')}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
