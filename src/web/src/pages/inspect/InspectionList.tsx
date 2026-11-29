import { useDeferredValue, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import type { InspectionSummary } from '../../api/types';
import { permissions, qk, useApi, useMe } from '../../app/context';
import { ButtonLink, Card, EmptyState, ErrorState, Pill, Segmented, SkeletonRows, Table, TextInput, type Column } from '../../components';
import { useT, type MessageKey } from '../../i18n';
import { formatDate } from '../../lib/dates';
import { RESULT_TONE, STATUS_TONE } from './labels';

type View = 'mine' | 'all';

/** Inspections the user can see; "My open" by default for inspectors. Full register filters come in T11. */
export function InspectionList() {
  const api = useApi();
  const me = useMe();
  const t = useT();
  const navigate = useNavigate();
  const perms = permissions(me);
  const [view, setView] = useState<View>(perms.canInspect ? 'mine' : 'all');
  const [q, setQ] = useState('');
  const search = useDeferredValue(q.trim());
  const query = view === 'mine' ? { mine: true, status: 'InProgress,Returned', q: search || undefined } : { q: search || undefined };
  const list = useQuery({ queryKey: qk.inspections('list', query), queryFn: () => api.getInspections({ ...query, pageSize: 100 }) });

  const columns: Column<InspectionSummary>[] = [
    { key: 'number', header: t('inspect.number'), render: (x) => <strong>{x.number}</strong> },
    { key: 'status', header: t('inspect.status'), render: (x) => <Pill tone={STATUS_TONE[x.status]}>{t(`status.${x.status}` as MessageKey)}</Pill> },
    { key: 'result', header: t('inspect.result'), render: (x) => (x.result === 'None' ? '–' : <Pill tone={RESULT_TONE[x.result]}>{t(`result.${x.result}` as MessageKey)}</Pill>) },
    { key: 'order', header: t('inspect.order'), render: (x) => x.orderNo || '–' },
    { key: 'item', header: t('inspect.item'), render: (x) => [x.itemNo, x.itemName].filter(Boolean).join(' ') || '–' },
    { key: 'site', header: t('common.site'), render: (x) => x.siteCode },
    { key: 'inspector', header: t('inspect.inspector'), render: (x) => x.inspectorName },
    { key: 'date', header: t('inspect.date'), render: (x) => formatDate(x.createdAt) },
  ];

  return (
    <div className="page">
      <header className="page-head">
        <h1 className="h1">{t('nav.inspections')}</h1>
        {perms.canInspect ? (
          <ButtonLink to="/inspect/new" icon="plus" size="md">
            {t('nav.newInspection')}
          </ButtonLink>
        ) : null}
      </header>
      <Card pad>
        <div className="toolbar">
          {perms.canInspect ? (
            <Segmented<View>
              ariaLabel={t('nav.inspections')}
              options={[
                { value: 'mine', label: t('inspect.myOpen') },
                { value: 'all', label: t('inspect.all') },
              ]}
              value={view}
              onChange={setView}
            />
          ) : null}
          <TextInput type="search" aria-label={t('common.search')} placeholder={t('common.search')} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {list.isLoading ? (
          <SkeletonRows rows={5} label={t('common.loading')} />
        ) : list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : (list.data?.items.length ?? 0) === 0 ? (
          <EmptyState icon="clipboard" title={t('inspect.none')} />
        ) : (
          <Table caption={t('nav.inspections')} columns={columns} rows={list.data!.items} rowKey={(x) => x.id} onRowClick={(x) => navigate(`/inspections/${x.id}`)} />
        )}
      </Card>
    </div>
  );
}
