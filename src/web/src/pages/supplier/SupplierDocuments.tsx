import { useQuery } from '@tanstack/react-query';
import type { SupplierDocument } from '../../api/types';
import { qk, useApi, useMe } from '../../app/context';
import { Card, EmptyState, ErrorState, SkeletonRows, Table, useClientPage, Pager, type Column } from '../../components';
import { useI18n, useT } from '../../i18n';
import { formatDate } from '../../lib/dates';
import { FileBadge, kindLabel } from '../documents/labels';

/** Release 4 (D1): instruction documents DAFA shares with suppliers (current approved revision only). */
export function SupplierDocumentList() {
  const api = useApi();
  const me = useMe();
  const t = useT();
  const { language } = useI18n();
  const list = useQuery({ queryKey: qk.supplier('documents'), queryFn: () => api.getSupplierDocuments() });
  const { rows, paging, total } = useClientPage(list.data ?? [], 'supplier-documents');
  const columns: Column<SupplierDocument>[] = [
    {
      key: 'doc',
      header: t('doc.document'),
      className: 'cell-wide',
      render: (d) => (
        <span className="doc-cell">
          <FileBadge type={d.fileType} />
          <span className="doc-cell__text">
            <strong>{d.title}</strong>
            <span className="caption">
              {d.number} · {kindLabel(t, d.kind)}
            </span>
          </span>
        </span>
      ),
    },
    { key: 'rev', header: t('doc.rev'), className: 'nowrap', render: (d) => d.revision },
    { key: 'effective', header: t('doc.effective'), className: 'nowrap', render: (d) => formatDate(d.effectiveAt) },
    { key: 'linked', header: t('doc.linkedTo'), render: (d) => d.linkedTo.join(', ') || '–' },
    { key: 'lang', header: t('common.language'), className: 'nowrap', render: (d) => d.languages.map((l) => l.toUpperCase()).join(', ') },
    {
      key: 'open',
      header: <span className="sr-only">{t('doc.open')}</span>,
      label: t('doc.open'),
      className: 'nowrap',
      render: (d) => (
        <span className="doc-actions">
          <a className="btn btn--tint btn--sm" href={api.supplierDocumentUrl(d.id, language)} target="_blank" rel="noreferrer">
            {t('doc.open')}
          </a>
          <a className="link-button" href={api.supplierDocumentUrl(d.id, 'en', true)} download={`${d.number}_Rev${d.revision}.${d.fileType ?? 'pdf'}`}>
            {t('doc.download')}
          </a>
        </span>
      ),
    },
  ];
  return (
    <div className="page">
      <header className="page-head page-head--stack">
        <h1 className="h1">{t('nav.documents')}</h1>
        <p className="secondary">{t('doc.supplierIntro', { supplier: me.supplierName ?? '' })}</p>
      </header>
      <Card pad>
        {list.isLoading ? (
          <SkeletonRows rows={4} label={t('common.loading')} />
        ) : list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : total === 0 ? (
          <EmptyState icon="doc" title={t('doc.supplierNone')} />
        ) : (
          <>
            <Table caption={t('nav.documents')} columns={columns} rows={rows} rowKey={(d) => d.id} />
            <Pager total={total} paging={paging} label={t('nav.documents')} />
          </>
        )}
      </Card>
    </div>
  );
}
