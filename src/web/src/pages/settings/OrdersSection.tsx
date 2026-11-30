import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { qk, useApi } from '../../app/context';
import { Button, Card, CardTitle, ErrorState, Pill, SkeletonRows, PagedTable, useToast, type Column } from '../../components';
import type { OrderSourceStatus } from '../../api/types';
import { formatDateTime } from '../../lib/dates';

const columns: Column<OrderSourceStatus>[] = [
  { key: 'site', header: 'Site', render: (s) => `${s.siteCode} · ${s.siteName}` },
  { key: 'source', header: 'Source', render: (s) => <Pill tone={s.source === 'Not configured' ? 'amber' : s.source === 'Demo' ? 'blue' : 'green'}>{s.source === 'Sql' ? 'ERP database' : s.source === 'Demo' ? 'Demo data' : s.source}</Pill> },
  { key: 'production', header: 'Production orders', render: (s) => s.productionOrders.toLocaleString() },
  { key: 'purchase', header: 'Purchase orders', render: (s) => s.purchaseOrders.toLocaleString() },
  { key: 'synced', header: 'Last sync', render: (s) => (s.lastSyncedAt ? formatDateTime(s.lastSyncedAt) : 'Never') },
];

/** Admin: where each site's orders come from, and a manual sync. */
export function OrdersSection() {
  const api = useApi();
  const client = useQueryClient();
  const toast = useToast();
  const status = useQuery({ queryKey: qk.admin('order-status'), queryFn: () => api.getOrderSourceStatus() });
  const sync = useMutation({
    mutationFn: () => api.syncOrders(),
    onSuccess: (result) => {
      client.setQueryData(qk.admin('order-status'), result.sites);
      void client.invalidateQueries({ queryKey: ['orders'] });
      toast.show(result.summary);
    },
    onError: (e) => toast.error(e),
  });
  return (
    <Card pad>
      <CardTitle
        action={
          <Button variant="secondary" size="md" icon="refresh" loading={sync.isPending} onClick={() => sync.mutate()}>
            Sync now
          </Button>
        }
      >
        Orders
      </CardTitle>
      <p className="muted settings-intro">
        Production and purchase orders are read from each site&apos;s ERP database every 15 minutes. Nothing is written back. The connection per site is set by IT in the server
        configuration (see docs/ORDER_SOURCE.md).
      </p>
      {status.isLoading ? (
        <SkeletonRows rows={4} label="Loading" />
      ) : status.isError ? (
        <ErrorState onRetry={() => void status.refetch()} />
      ) : (
        <PagedTable tableId="admin-order-sources" caption="Order sources" columns={columns} rows={status.data ?? []} rowKey={(s) => s.siteId} />
      )}
    </Card>
  );
}
