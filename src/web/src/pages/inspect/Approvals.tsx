import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { permissions, qk, useApi, useMe } from '../../app/context';
import { Card, CardTitle, EmptyState, ErrorState, Pager, SkeletonRows, usePaging } from '../../components';
import { useT } from '../../i18n';
import { ConcessionCards } from '../flow/Concessions';
import { CONCESSION_WAITING } from '../flow/labels';
import { InspectionTable } from './InspectionList';

/**
 * Everything waiting for this user's decision: inspections to approve (QC managers), inspections
 * waiting for a second approval by rule, and concessions waiting for them (Release 4, P22).
 */
export function Approvals() {
  const api = useApi();
  const me = useMe();
  const t = useT();
  const perms = permissions(me);
  const paging = usePaging('approvals');
  const first = useQuery({
    queryKey: qk.inspections('approvals', { page: paging.page, pageSize: paging.pageSize }),
    queryFn: () => api.getInspections({ status: 'Submitted', page: paging.page, pageSize: paging.pageSize }),
    enabled: perms.canApprove,
  });
  const second = useQuery({
    queryKey: qk.inspections('approvals', 'second'),
    queryFn: () => api.getInspections({ secondApprovalForMe: true, pageSize: 50 }),
    enabled: perms.canSeeNcr,
  });
  const concessions = useQuery({
    queryKey: qk.concessions('approvals'),
    queryFn: () => api.getConcessions({ status: CONCESSION_WAITING, waitingForMe: true, pageSize: 50 }),
    enabled: perms.canSeeNcr,
  });
  // Release 4 (D1): document revisions waiting for this user's approval.
  const documents = useQuery({
    queryKey: qk.documents('list', 'approvals'),
    queryFn: () => api.getDocuments({ waitingForMe: true, status: 'All', pageSize: 50 }),
    enabled: perms.canManageDocuments,
  });
  const documentRows = documents.data?.items ?? [];
  const secondRows = second.data?.items ?? [];
  const concessionRows = concessions.data?.items ?? [];

  if (!perms.canSeeNcr) {
    return (
      <div className="page">
        <Card pad>
          <EmptyState icon="check" title={t('nav.approvals')} text={t('approvals.notAllowed')} />
        </Card>
      </div>
    );
  }
  const nothingElse = !second.isLoading && !concessions.isLoading && secondRows.length === 0 && concessionRows.length === 0 && documentRows.length === 0;
  return (
    <div className="page">
      <header className="page-head page-head--stack">
        <h1 className="h1">{t('nav.approvals')}</h1>
        <p className="secondary">{t('approvals.intro')}</p>
      </header>
      {secondRows.length > 0 ? (
        <Card pad>
          <CardTitle>{t('approvals.second')}</CardTitle>
          <p className="caption">{t('approvals.secondHint')}</p>
          <InspectionTable caption={t('approvals.second')} rows={secondRows} />
        </Card>
      ) : null}
      {concessionRows.length > 0 ? (
        <Card pad>
          <CardTitle>{t('approvals.concessions')}</CardTitle>
          <ConcessionCards caption={t('approvals.concessions')} rows={concessionRows} />
        </Card>
      ) : null}
      {documentRows.length > 0 ? (
        <Card pad>
          <CardTitle>{t('approvals.documents')}</CardTitle>
          <ul className="doc-approvals">
            {documentRows.map((d) => (
              <li key={d.id}>
                <Link to={`/settings/documents/${d.id}`}>
                  <strong>{d.title}</strong>
                </Link>
                <span className="caption">
                  {d.number} · {t('doc.rev')} {d.pendingRevision} · {d.siteCode === 'Group' ? t('doc.group') : d.siteCode} · {d.ownerName}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      {perms.canApprove ? (
        <Card pad>
          {secondRows.length > 0 || concessionRows.length > 0 || documentRows.length > 0 ? <CardTitle>{t('approvals.first')}</CardTitle> : null}
          {first.isLoading ? (
            <SkeletonRows rows={4} label={t('common.loading')} />
          ) : first.isError ? (
            <ErrorState onRetry={() => void first.refetch()} />
          ) : (first.data?.items.length ?? 0) === 0 ? (
            <EmptyState icon="check" title={t('approvals.none')} />
          ) : (
            <>
              <InspectionTable caption={t('nav.approvals')} rows={first.data!.items} />
              <Pager total={first.data!.total} paging={paging} label={t('nav.approvals')} />
            </>
          )}
        </Card>
      ) : nothingElse ? (
        <Card pad>
          <EmptyState icon="check" title={t('approvals.none')} />
        </Card>
      ) : null}
    </div>
  );
}
