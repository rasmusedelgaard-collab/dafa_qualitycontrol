import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { qk, useApi } from '../../app/context';
import { Link } from 'react-router-dom';
import { Button, Card, CardTitle, EmptyState, ErrorState, Modal, Segmented, SkeletonRows, PagedTable, useToast, type Column } from '../../components';
import type { OutboxMessage } from '../../api/types';
import { formatDateTime } from '../../lib/dates';
import { useT } from '../../i18n';

const outboxColumns: Column<OutboxMessage>[] = [
  { key: 'at', header: 'Created', render: (m) => formatDateTime(m.createdAt) },
  { key: 'to', header: 'To', render: (m) => m.to },
  { key: 'subject', header: 'Subject', render: (m) => m.subject },
  { key: 'sent', header: 'Sent', render: (m) => (m.sentAt ? formatDateTime(m.sentAt) : m.lastError ?? 'Waiting') },
];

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
  const [shown, setShown] = useState<OutboxMessage | null>(null);
  const outbox = useQuery({ queryKey: qk.admin('outbox'), queryFn: () => api.getOutbox() });
  return (
    <>
      <Card pad>
        <CardTitle>E-mail outbox</CardTitle>
        <p className="muted settings-intro">Every e-mail the app sends, newest first, with when it was sent or why it failed. On the test site e-mails stay here instead of being sent.</p>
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
