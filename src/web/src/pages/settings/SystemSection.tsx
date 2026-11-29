import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { qk, useApi } from '../../app/context';
import { Button, Card, CardTitle, EmptyState, ErrorState, Modal, Segmented, SkeletonRows, Table, useToast, type Column } from '../../components';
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
  const [shown, setShown] = useState<OutboxMessage | null>(null);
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
          <>
            <p className="caption">Open an e-mail to read it.</p>
            <Table caption="E-mail outbox" columns={outboxColumns} rows={outbox.data ?? []} rowKey={(m) => m.id} onRowClick={setShown} />
          </>
        )}
      </Card>
      {shown ? <OutboxPreview message={shown} onClose={() => setShown(null)} /> : null}
    </>
  );
}

/**
 * One outbox e-mail as the recipient would see it. The HTML version is shown in a sandboxed frame
 * (no scripts, no forms, links do not open), the text version as plain text.
 */
function OutboxPreview({ message, onClose }: { message: OutboxMessage; onClose: () => void }) {
  const [view, setView] = useState<'html' | 'text'>(message.htmlBody ? 'html' : 'text');
  return (
    <Modal
      wide
      title={message.subject}
      subtitle={`To ${message.to} · ${formatDateTime(message.createdAt)}`}
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      {message.htmlBody ? (
        <Segmented<'html' | 'text'>
          ariaLabel="Version"
          options={[
            { value: 'html', label: 'HTML' },
            { value: 'text', label: 'Text' },
          ]}
          value={view}
          onChange={setView}
        />
      ) : null}
      {view === 'html' && message.htmlBody ? (
        <iframe title={`E-mail: ${message.subject}`} sandbox="" srcDoc={message.htmlBody} className="outbox-frame" />
      ) : (
        <pre className="outbox-text">{message.body}</pre>
      )}
    </Modal>
  );
}
