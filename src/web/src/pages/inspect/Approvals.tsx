import { useQuery } from '@tanstack/react-query';
import { permissions, qk, useApi, useMe } from '../../app/context';
import { Card, EmptyState, ErrorState, Pager, SkeletonRows, usePaging } from '../../components';
import { useT } from '../../i18n';
import { InspectionTable } from './InspectionList';

/** Inspections waiting for a QC manager: open one to approve it or return it. */
export function Approvals() {
  const api = useApi();
  const me = useMe();
  const t = useT();
  const paging = usePaging('approvals');
  const list = useQuery({
    queryKey: qk.inspections('approvals', { page: paging.page, pageSize: paging.pageSize }),
    queryFn: () => api.getInspections({ status: 'Submitted', page: paging.page, pageSize: paging.pageSize }),
    enabled: permissions(me).canApprove,
  });

  if (!permissions(me).canApprove) {
    return (
      <div className="page">
        <Card pad>
          <EmptyState icon="check" title={t('nav.approvals')} text={t('approvals.notAllowed')} />
        </Card>
      </div>
    );
  }
  return (
    <div className="page">
      <header className="page-head page-head--stack">
        <h1 className="h1">{t('nav.approvals')}</h1>
        <p className="secondary">{t('approvals.intro')}</p>
      </header>
      <Card pad>
        {list.isLoading ? (
          <SkeletonRows rows={4} label={t('common.loading')} />
        ) : list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : (list.data?.items.length ?? 0) === 0 ? (
          <EmptyState icon="check" title={t('approvals.none')} />
        ) : (
          <>
            <InspectionTable caption={t('nav.approvals')} rows={list.data!.items} />
            <Pager total={list.data!.total} paging={paging} label={t('nav.approvals')} />
          </>
        )}
      </Card>
    </div>
  );
}
