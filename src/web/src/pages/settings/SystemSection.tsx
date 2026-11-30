import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { qk, useApi } from '../../app/context';
import { Link } from 'react-router-dom';
import { Button, Card, CardTitle, EmptyState, ErrorState, Modal, Pill, Segmented, SkeletonRows, PagedTable, useToast, type Column } from '../../components';
import type { OutboxMessage, OutboxStatus } from '../../api/types';
import { formatDateTime } from '../../lib/dates';
import { useT } from '../../i18n';

const STATUS_TONE: Record<OutboxStatus, 'green' | 'gray' | 'amber' | 'red'> = { Sent: 'green', Waiting: 'gray', Retrying: 'amber', Failed: 'red' };
const STATUS_LABEL: Record<OutboxStatus, string> = { Sent: 'Sent', Waiting: 'Waiting', Retrying: 'Retrying', Failed: 'Failed' };

/** What the status column says beside the status: when it was sent, or the error and the next attempt. */
function outboxDetail(m: OutboxMessage): string {
  if (m.sentAt) return formatDateTime(m.sentAt);
  const next = m.status === 'Retrying' && m.nextAttemptAt ? `Next try ${formatDateTime(m.nextAttemptAt)}. ` : '';
  const tries = m.attempts > 0 ? `${m.attempts} attempt(s). ` : '';
  return `${tries}${next}${m.lastError ?? ''}`.trim();
}

/** Admin: Settings › Background jobs (the e-mail outbox and the audit log have their own subpages). */
export function SystemSection() {
  const api = useApi();
  const toast = useToast();
  const client = useQueryClient();
  const jobs = useMutation({
    mutationFn: () => api.runJobs(),
    onSuccess: (results) => {
      toast.show(results.map((r) => `${r.name}: ${r.result}`).join(' '));
      void client.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: (e) => toast.error(e),
  });

  return (
    <Card pad>
      <CardTitle
        action={
          <Button variant="secondary" size="md" icon="refresh" loading={jobs.isPending} onClick={() => jobs.mutate()}>
            Run jobs now
          </Button>
        }
      >
        Background jobs
      </CardTitle>
      <p className="muted settings-intro">
        The jobs run by themselves: e-mails every 5 minutes, order sync and the master data sync check every 15 minutes (each source syncs on the schedule set under <Link to="/settings/data-sync">Data sync</Link>), CAPA reminders every hour and data retention once a day. Run them now to see their result at once. Who did what is in the{' '}
        <Link to="/settings/audit">audit log</Link>; the e-mails are in the <Link to="/settings/outbox">e-mail outbox</Link>.
      </p>
    </Card>
  );
}

/** Admin: Settings › E-mail outbox (Release 4: its own subpage). */
export function OutboxSection() {
  const api = useApi();
  const t = useT();
  const toast = useToast();
  const client = useQueryClient();
  const [shown, setShown] = useState<OutboxMessage | null>(null);
  const outbox = useQuery({ queryKey: qk.admin('outbox'), queryFn: () => api.getOutbox() });
  // Release 4, batch I: in test mode nothing is sent, so there is nothing to send again.
  const email = useQuery({ queryKey: qk.admin('email'), queryFn: () => api.getEmailStatus() });
  const testMode = email.data?.provider === 'Outbox';
  const retry = useMutation({
    mutationFn: (m: OutboxMessage) => api.retryEmail(m.id),
    onSuccess: () => {
      toast.show('The e-mail will be sent again on the next run (within 5 minutes).');
      void client.invalidateQueries({ queryKey: qk.admin('outbox') });
      void client.invalidateQueries({ queryKey: qk.admin('email') });
    },
    onError: (e) => toast.error(e),
  });
  const outboxColumns: Column<OutboxMessage>[] = [
    { key: 'at', header: 'Created', className: 'nowrap', render: (m) => formatDateTime(m.createdAt) },
    { key: 'to', header: 'To', render: (m) => m.to },
    { key: 'subject', header: 'Subject', className: 'cell-wide', render: (m) => m.subject },
    {
      key: 'status',
      header: 'Status',
      render: (m) => (
        <span className="stack" style={{ gap: 2 }}>
          <Pill small tone={STATUS_TONE[m.status]}>
            {STATUS_LABEL[m.status]}
          </Pill>
          {outboxDetail(m) ? <span className="caption">{outboxDetail(m)}</span> : null}
        </span>
      ),
    },
    ...(email.data && !testMode
      ? [
          {
            key: 'retry',
            header: '',
            className: 'nowrap',
            render: (m: OutboxMessage) =>
              m.status === 'Failed' || m.status === 'Retrying' ? (
                <Button
                  variant="ghost"
                  size="sm"
                  icon="refresh"
                  loading={retry.isPending && retry.variables?.id === m.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    retry.mutate(m);
                  }}
                >
                  Send again
                </Button>
              ) : null,
          },
        ]
      : []),
  ];
  return (
    <>
      <Card pad>
        <CardTitle>E-mail outbox</CardTitle>
        <p className="muted settings-intro">
          Every e-mail the app sends, newest first, with when it was sent or why it failed. A failed e-mail is tried again later by itself; how and when is under <Link to="/settings/email">E-mail</Link>. {testMode ? 'Test mode: e-mails stay here instead of being sent.' : ''}
        </p>
        {outbox.isLoading ? (
          <SkeletonRows rows={3} label={t('common.loading')} />
        ) : outbox.isError ? (
          <ErrorState onRetry={() => void outbox.refetch()} />
        ) : (outbox.data?.length ?? 0) === 0 ? (
          <EmptyState compact title="No e-mails yet" text="On the test site e-mails are kept here instead of being sent." />
        ) : (
          <>
            <p className="caption">Open an e-mail to read it.</p>
            <PagedTable tableId="admin-outbox" caption="E-mail outbox" columns={outboxColumns} rows={outbox.data ?? []} rowKey={(m) => m.id} onRowClick={setShown} />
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
