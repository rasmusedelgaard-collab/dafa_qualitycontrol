import { useMutation, useQuery } from '@tanstack/react-query';
import { qk, useApi } from '../../app/context';
import { Button, Card, CardTitle, EmptyState, ErrorState, SkeletonRows, Table, useToast, type Column } from '../../components';
import type { AuditEvent, OutboxMessage } from '../../api/types';
import { formatDateTime } from '../../lib/dates';
import { useT } from '../../i18n';

const auditColumns: Column<AuditEvent>[] = [
  { key: 'at', header: 'When', render: (a) => formatDateTime(a.at) },
  { key: 'user', header: 'Who', render: (a) => a.userName },
  { key: 'what', header: 'What', render: (a) => `${a.entityType} · ${a.action}` },
  { key: 'text', header: 'Details', render: (a) => a.text },
];

const outboxColumns: Column<OutboxMessage>[] = [
  { key: 'at', header: 'Created', render: (m) => formatDateTime(m.createdAt) },
  { key: 'to', header: 'To', render: (m) => m.to },
  { key: 'subject', header: 'Subject', render: (m) => m.subject },
  { key: 'sent', header: 'Sent', render: (m) => (m.sentAt ? formatDateTime(m.sentAt) : m.lastError ?? 'Waiting') },
];

/** Admin: audit log, e-mail outbox and background jobs. Shown under Settings > System. */
export function SystemSection() {
  const api = useApi();
  const t = useT();
  const toast = useToast();
  const audit = useQuery({ queryKey: qk.admin('audit'), queryFn: () => api.getAudit({ pageSize: 50 }) });
  const outbox = useQuery({ queryKey: qk.admin('outbox'), queryFn: () => api.getOutbox() });
  const jobs = useMutation({
    mutationFn: () => api.runJobs(),
    onSuccess: (results) => toast.show(results.map((r) => `${r.name}: ${r.result}`).join(' ')),
    onError: (e) => toast.error(e),
  });

  return (
    <>
      <Card pad>
        <CardTitle
          action={
            <Button variant="secondary" size="md" icon="refresh" loading={jobs.isPending} onClick={() => jobs.mutate()}>
              Run jobs now
            </Button>
          }
        >
          Audit log
        </CardTitle>
        {audit.isLoading ? (
          <SkeletonRows rows={4} label={t('common.loading')} />
        ) : audit.isError ? (
          <ErrorState onRetry={() => void audit.refetch()} />
        ) : (audit.data?.items.length ?? 0) === 0 ? (
          <EmptyState compact title="Nothing recorded yet" />
        ) : (
          <Table caption="Audit log" columns={auditColumns} rows={audit.data?.items ?? []} rowKey={(a) => `${a.at}${a.text}`} />
        )}
      </Card>
      <Card pad>
        <CardTitle>E-mail outbox</CardTitle>
        {outbox.isLoading ? (
          <SkeletonRows rows={3} label={t('common.loading')} />
        ) : outbox.isError ? (
          <ErrorState onRetry={() => void outbox.refetch()} />
        ) : (outbox.data?.length ?? 0) === 0 ? (
          <EmptyState compact title="No e-mails yet" text="On the test site e-mails are kept here instead of being sent." />
        ) : (
          <Table caption="E-mail outbox" columns={outboxColumns} rows={outbox.data ?? []} rowKey={(m) => m.id} />
        )}
      </Card>
    </>
  );
}
