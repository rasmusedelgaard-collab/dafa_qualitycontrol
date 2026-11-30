import { Link } from 'react-router-dom';
import type { InspectionSummary } from '../../api/types';
import { useLookups } from '../../app/context';
import { Pill } from '../../components';
import { useT, useText, type MessageKey } from '../../i18n';
import { formatDate } from '../../lib/dates';
import { formatNumber } from '../../lib/displayFormat';
import { RESULT_TONE, STATUS_TONE } from './labels';

/** Inspections as a list of cards: the register on a phone, and My work. */
export function InspectionCards({ rows, caption, className }: { rows: InspectionSummary[]; caption: string; className?: string }) {
  const t = useT();
  const text = useText();
  const { inspectionTypes } = useLookups();
  return (
    <ul className={['inspection-cards', className].filter(Boolean).join(' ')} aria-label={caption}>
      {rows.map((x) => (
        <li key={x.id}>
          <Link to={`/inspections/${x.id}`} className="inspection-card">
            <span className="inspection-card__top">
              <strong>{x.number}</strong>
              <Pill small tone={STATUS_TONE[x.status]}>
                {t(`status.${x.status}` as MessageKey)}
              </Pill>
              {x.result !== 'None' ? (
                <Pill small tone={RESULT_TONE[x.result]}>
                  {t(`result.${x.result}` as MessageKey)}
                </Pill>
              ) : null}
              {x.originalNumber ? (
                <Pill small tone="gray">
                  {t('reinspect.short')}
                </Pill>
              ) : null}
              {x.score !== null && x.score !== undefined ? (
                <Pill small tone="blue">
                  {t('list.score')} {formatNumber(x.score, 1)} %
                </Pill>
              ) : null}
            </span>
            <span>{[x.orderNo, [x.itemNo, x.itemName].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}</span>
            <span className="caption">
              {x.siteCode} · {text(inspectionTypes.find((y) => y.id === x.inspectionTypeId)?.name)} · {x.inspectorName} · {formatDate(x.submittedAt ?? x.createdAt)}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
