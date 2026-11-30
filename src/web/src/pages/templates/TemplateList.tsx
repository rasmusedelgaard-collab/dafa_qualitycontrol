import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { permissions, qk, useApi, useLookups, useMe } from '../../app/context';
import { Button, Card, EmptyState, ErrorState, Pill, Pager, SkeletonRows, Table, useTableView, useToast, type Column } from '../../components';
import type { TemplateSummary } from '../../api/types';
import { SAMPLING_LABEL, STATUS_TONE, emptyTemplate } from './labels';
import { formatDate } from '../../lib/dates';
import { useT, useText } from '../../i18n';

/** Checklists, one row per version: the current published version, open drafts and retired versions. */
export function TemplateList() {
  const api = useApi();
  const me = useMe();
  const t = useT();
  const text = useText();
  const navigate = useNavigate();
  const toast = useToast();
  const client = useQueryClient();
  const { inspectionTypes, productTypes } = useLookups();
  const canEdit = permissions(me).canManageTemplates;
  const list = useQuery({ queryKey: qk.templates(), queryFn: () => api.getTemplates() });
  const create = useMutation({
    mutationFn: () => api.createTemplate({ ...emptyTemplate(), name: 'New checklist' }),
    onSuccess: (created) => {
      void client.invalidateQueries({ queryKey: qk.templates() });
      navigate(`/templates/${created.id}`);
    },
    onError: (e) => toast.error(e),
  });

  const typeNames = (ids: string[]) => ids.map((id) => text(inspectionTypes.find((x) => x.id === id)?.name)).filter(Boolean).join(', ');
  const productNames = (ids: string[]) => (ids.length === 0 ? 'All' : ids.map((id) => productTypes.find((x) => x.id === id)?.code ?? '?').join(', '));
  const columns: Column<TemplateSummary>[] = [
    { key: 'name', header: 'Checklist', render: (x) => <strong>{x.name}</strong> },
    { key: 'version', header: 'Version', render: (x) => `v${x.version}` },
    { key: 'status', header: 'Status', render: (x) => <Pill tone={STATUS_TONE[x.status]}>{x.status}</Pill> },
    { key: 'types', header: 'Inspection types', render: (x) => typeNames(x.inspectionTypeIds) || '–' },
    { key: 'products', header: 'Product types', render: (x) => productNames(x.productTypeIds) },
    { key: 'sampling', header: 'Sampling', render: (x) => SAMPLING_LABEL[x.sampling] ?? x.sampling },
    { key: 'items', header: 'Items', render: (x) => x.itemCount },
    { key: 'published', header: 'Published', render: (x) => (x.publishedAt ? formatDate(x.publishedAt) : '–') },
  ];
  // Retired versions last, so the list shows what is in use first.
  const sorted = [...(list.data ?? [])].sort((a, b) => Number(a.status === 'Retired') - Number(b.status === 'Retired') || a.name.localeCompare(b.name) || b.version - a.version);

  const view = useTableView<TemplateSummary>(
    sorted,
    [
      { key: 'name', sort: (x) => x.name.toLowerCase() },
      { key: 'status', filter: (x) => ({ value: x.status, label: x.status }) },
      { key: 'types', filter: (x) => (x.inspectionTypeIds.length === 1 ? { value: x.inspectionTypeIds[0]!, label: typeNames(x.inspectionTypeIds) } : null) },
      { key: 'published', sort: (x) => x.publishedAt },
    ],
    { tableId: 'templates' },
  );

  return (
    <div className="page">
      <header className="page-head page-head--stack">
        <h1 className="h1">{t('nav.templates')}</h1>
        <p className="muted">Checklists per inspection type and product type. A published version never changes; start a new version to change it.</p>
      </header>
      <Card pad>
        {canEdit ? (
          <div className="toolbar">
            <Button icon="plus" size="md" loading={create.isPending} onClick={() => create.mutate()}>
              New checklist
            </Button>
          </div>
        ) : null}
        {list.isLoading ? (
          <SkeletonRows rows={5} label={t('common.loading')} />
        ) : list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : sorted.length === 0 ? (
          <EmptyState icon="list" title="No checklists yet" text={canEdit ? 'Create the first checklist.' : undefined} />
        ) : (
          <>
            <Table caption="Checklists" columns={view.decorate(columns)} rows={view.rows} rowKey={(x) => x.id} sort={view.sort} onSort={view.setSort} onRowClick={(x) => navigate(`/templates/${x.id}`)} />
            <Pager total={view.total} paging={view.paging} label="Checklists" />
          </>
        )}
      </Card>
    </div>
  );
}
