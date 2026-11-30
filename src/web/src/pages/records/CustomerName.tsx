import type { ComplaintListItem } from '../../api/types';
import { Pill } from '../../components';
import { useT } from '../../i18n';

/** Round 3, batch B: the customer as "number name", or the typed name with "Not in the customer list". */
export function CustomerName({ c }: { c: Pick<ComplaintListItem, 'customerId' | 'customerNo' | 'customerName'> }) {
  const t = useT();
  return (
    <span className="customer-name">
      {c.customerNo ? <span className="customer-name__no">{c.customerNo}</span> : null}
      <span>{c.customerName}</span>
      {c.customerId ? null : (
        <Pill small tone="gray">
          {t('complaint.notLinked')}
        </Pill>
      )}
    </span>
  );
}
