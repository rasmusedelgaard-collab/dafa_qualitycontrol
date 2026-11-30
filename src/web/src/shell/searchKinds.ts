// What the top-bar search and the full results view (round 3, batch A) say about each kind of result.
import type { SearchKind } from '../api/types';
import { useT, type MessageKey } from '../i18n';
import { formatNumber } from '../lib/displayFormat';

export const SEARCH_MIN = 2;

export const KIND_LABEL: Record<SearchKind, MessageKey> = {
  items: 'search.items',
  orders: 'search.orders',
  inspections: 'nav.inspections',
  defects: 'nav.defects',
  ncrs: 'nav.ncr',
  capas: 'nav.capa',
  complaints: 'nav.complaints',
  selfInspections: 'nav.selfInspections',
  suppliers: 'search.suppliers',
  customers: 'search.customers',
  checklists: 'nav.templates',
};

/** The full results view: every group, or one group with all of its results. */
export function searchPageLink(q: string, kind?: SearchKind): string {
  return `/search?q=${encodeURIComponent(q)}${kind ? `&kind=${kind}` : ''}`;
}

/** A result's status, severity, order kind or order count, in the user's language. */
export function useHitMeta() {
  const t = useT();
  return (kind: SearchKind, hit: { status?: string | null; orders?: number | null; complaints?: number | null }): string | null => {
    if (hit.orders != null) {
      const orders = t('search.orderCount', { n: formatNumber(hit.orders) });
      // Round 3, batch B: customers also count their complaints.
      return hit.complaints != null ? `${orders} · ${t('search.complaintCount', { n: formatNumber(hit.complaints) })}` : orders;
    }
    const code = hit.status;
    if (!code) return null;
    if (kind === 'inspections') return t(`status.${code}` as MessageKey);
    if (kind === 'capas') return t(`capaStatus.${code}` as MessageKey);
    if (kind === 'defects') return t(`severity.${code}` as MessageKey);
    if (kind === 'ncrs') return t(`ncr.status.${code}` as MessageKey);
    if (kind === 'orders') return t(code === 'Purchase' ? 'search.purchaseOrder' : 'search.productionOrder');
    if (kind === 'suppliers') return t('search.inactive');
    if (kind === 'complaints') return t(`complaint.status.${code}` as MessageKey);
    if (kind === 'selfInspections') return t(`self.status.${code}` as MessageKey);
    return code;
  };
}
