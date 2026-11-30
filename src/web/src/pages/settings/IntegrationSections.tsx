import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { qk, useApi, useLookups } from '../../app/context';
import { Button, Card, CardTitle, EmptyState, ErrorState, Field, Modal, PagedTable, Pill, Select, SkeletonRows, TextInput, useToast, type Column } from '../../components';
import type { AiAdmin, AiSettingsInput, AiTestResult, EmailStatus, Id, ReportingDataset, ReportingKey, ReportingKeyCreated } from '../../api/types';
import { formatDateTime } from '../../lib/dates';
import { fieldErrors } from '../../lib/errors';
import { formatNumber } from '../../lib/displayFormat';

// Release 4, batch I: Settings › E-mail (P03), Reporting API (P11) and AI assistance (P24).
// Admin screens are in English (DECISIONS.md). Secrets are server settings and are never shown.

function Loading({ label }: { label: string }) {
  return (
    <Card pad>
      <SkeletonRows rows={4} label={label} />
    </Card>
  );
}

function Failed({ onRetry }: { onRetry: () => void }) {
  return (
    <Card pad>
      <ErrorState onRetry={onRetry} />
    </Card>
  );
}

function Problems({ problems }: { problems: string[] }) {
  if (problems.length === 0) return null;
  return (
    <div className="test-result test-result--bad" role="alert">
      {problems.map((p) => (
        <div key={p}>{p}</div>
      ))}
    </div>
  );
}

const minutes = (m: number) => (m >= 60 ? `${m / 60} hour${m === 60 ? '' : 's'}` : `${m} minutes`);

// ----- E-mail -----

const PROVIDER_LABEL: Record<EmailStatus['provider'], string> = { Outbox: 'Test mode (outbox only)', Smtp: 'SMTP', Graph: 'Microsoft Graph' };

/** Admin: Settings › E-mail: how the server sends e-mail, a test e-mail and the retry rules. */
export function EmailSection() {
  const api = useApi();
  const toast = useToast();
  const client = useQueryClient();
  const status = useQuery({ queryKey: qk.admin('email'), queryFn: () => api.getEmailStatus() });
  const [to, setTo] = useState('');
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const refresh = () => {
    void client.invalidateQueries({ queryKey: qk.admin('email') });
    void client.invalidateQueries({ queryKey: qk.admin('outbox') });
  };
  const test = useMutation({
    mutationFn: () => api.sendTestEmail(to.trim() || undefined),
    onSuccess: (r) => {
      setErrors({});
      setResult({ ok: r.sent || r.queued, message: r.message });
      refresh();
    },
    onError: (e) => {
      const f = fieldErrors(e);
      setErrors(f);
      if (Object.keys(f).length === 0) toast.error(e);
    },
  });
  const retryFailed = useMutation({
    mutationFn: () => api.retryFailedEmails(),
    onSuccess: (r) => {
      toast.show(r.count === 0 ? 'No failed e-mails to send again.' : `${r.count} e-mail(s) will be sent again on the next run (within 5 minutes).`);
      refresh();
    },
    onError: (e) => toast.error(e),
  });

  if (status.isLoading) return <Loading label="Loading the e-mail settings" />;
  if (status.isError || !status.data) return <Failed onRetry={() => void status.refetch()} />;
  const s = status.data;
  const testMode = s.provider === 'Outbox';

  return (
    <>
      <Card pad>
        <CardTitle action={<Pill tone={testMode ? 'amber' : s.problems.length > 0 ? 'red' : 'green'}>{testMode ? 'Test mode' : s.problems.length > 0 ? 'Needs attention' : 'Sending'}</Pill>}>
          E-mail
        </CardTitle>
        <p className="muted settings-intro">
          Notifications are written to the <Link to="/settings/outbox">e-mail outbox</Link> first and sent from there every 5 minutes. How they are sent is a server setting, set up by the IT partner
          as described in the runbook (Microsoft Graph with an Entra app registration and the Mail.Send permission for one mailbox). Secrets are never stored in the app or shown here.
        </p>
        <div className="stack integration-body">
          <Problems problems={s.problems} />
          <dl className="capa-facts">
            <div>
              <dt>Sent through</dt>
              <dd>{PROVIDER_LABEL[s.provider]}</dd>
            </div>
            {testMode ? (
              <div>
                <dt>What happens</dt>
                <dd>E-mails stay in the outbox and are never sent.</dd>
              </div>
            ) : (
              <>
                <div>
                  <dt>Sender mailbox</dt>
                  <dd>{s.sender ?? '–'}</dd>
                </div>
                {s.provider === 'Graph' ? (
                  <>
                    <div>
                      <dt>Signs in with</dt>
                      <dd>{s.authentication ?? '–'}</dd>
                    </div>
                    {s.clientId ? (
                      <div>
                        <dt>App registration</dt>
                        <dd>
                          <code>{s.clientId}</code>
                          {s.tenantId ? (
                            <>
                              {' '}
                              in tenant <code>{s.tenantId}</code>
                            </>
                          ) : null}
                        </dd>
                      </div>
                    ) : null}
                    {s.clientId ? (
                      <div>
                        <dt>Client secret</dt>
                        <dd>
                          {s.secretConfigured ? (
                            <Pill small tone="green">
                              Set on the server
                            </Pill>
                          ) : (
                            <Pill small tone="red">
                              Not set
                            </Pill>
                          )}
                        </dd>
                      </div>
                    ) : null}
                    <div>
                      <dt>Copy in Sent Items</dt>
                      <dd>{s.saveToSentItems ? 'Yes' : 'No'}</dd>
                    </div>
                  </>
                ) : null}
              </>
            )}
            <div>
              <dt>Waiting</dt>
              <dd>{formatNumber(s.waiting, 0)}</dd>
            </div>
            <div>
              <dt>Being retried</dt>
              <dd>{formatNumber(s.retrying, 0)}</dd>
            </div>
            <div>
              <dt>Failed</dt>
              <dd>
                {s.failed > 0 ? (
                  <Pill small tone="red">
                    {formatNumber(s.failed, 0)}
                  </Pill>
                ) : (
                  '0'
                )}
              </dd>
            </div>
            <div>
              <dt>Sent in the last 7 days</dt>
              <dd>
                {formatNumber(s.sentLast7Days, 0)}
                {s.lastSentAt ? <span className="caption"> · last {formatDateTime(s.lastSentAt)}</span> : null}
              </dd>
            </div>
            {s.lastError ? (
              <div className="capa-facts__wide">
                <dt>Last error{s.lastErrorAt ? ` (e-mail of ${formatDateTime(s.lastErrorAt)})` : ''}</dt>
                <dd className="code-input">{s.lastError}</dd>
              </div>
            ) : null}
            {s.jobLastRunAt ? (
              <div className="capa-facts__wide">
                <dt>Last run of the e-mail job</dt>
                <dd>
                  {formatDateTime(s.jobLastRunAt)}
                  {s.jobLastResult ? ` · ${s.jobLastResult}` : ''}
                </dd>
              </div>
            ) : null}
          </dl>
        </div>
      </Card>

      <Card pad>
        <CardTitle>Send a test e-mail</CardTitle>
        <p className="muted settings-intro">
          {testMode
            ? 'In test mode the test e-mail is put in the outbox only, so you can see what a message looks like.'
            : 'Sends one e-mail at once through the server setting above and tells you whether it worked. A failed test is not tried again.'}
        </p>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            test.mutate();
          }}
        >
          <Field label="To" optional hint="Empty: your own e-mail address." error={errors.to}>
            {(p) => <TextInput {...p} type="email" autoComplete="email" value={to} onChange={(e) => setTo(e.target.value)} />}
          </Field>
          <div>
            <Button type="submit" variant="secondary" size="md" icon="send" loading={test.isPending}>
              Send test e-mail
            </Button>
          </div>
          {result ? (
            <p className={`test-result ${result.ok ? 'test-result--ok' : 'test-result--bad'}`} role="status">
              {result.message}
            </p>
          ) : null}
        </form>
      </Card>

      <Card pad>
        <CardTitle
          action={
            testMode ? null : (
              <Button variant="secondary" size="md" icon="refresh" loading={retryFailed.isPending} disabled={s.failed === 0} onClick={() => retryFailed.mutate()}>
                Send failed e-mails again
              </Button>
            )
          }
        >
          When sending fails
        </CardTitle>
        <p className="muted settings-intro">
          An e-mail is tried up to {s.maxAttempts} times. After a failed attempt it waits {s.retryMinutes.map(minutes).join(', then ')} before the next one (longer when Microsoft Graph asks for it),
          so a short outage at Microsoft or a missing permission does not lose e-mails. An e-mail that Graph refuses for good (for example an invalid address) is not tried again. When the cause is
          fixed, send the failed e-mails again here or one by one in the <Link to="/settings/outbox">outbox</Link>.
        </p>
        {testMode ? <p className="caption">Test mode: nothing is sent, so nothing can fail.</p> : null}
      </Card>
    </>
  );
}

// ----- Reporting API -----

const KEY_TONE: Record<ReportingKey['status'], 'green' | 'gray' | 'amber'> = { Active: 'green', Revoked: 'gray', Expired: 'amber' };

const EXPIRY_OPTIONS = [
  { value: '90', label: '90 days' },
  { value: '180', label: '180 days' },
  { value: '365', label: '1 year' },
  { value: '730', label: '2 years' },
  { value: 'never', label: 'Never (not recommended)' },
];

/** Admin: Settings › Reporting API: read-only API keys for Power BI and the datasets they read. */
export function ReportingSection() {
  const api = useApi();
  const toast = useToast();
  const client = useQueryClient();
  const overview = useQuery({ queryKey: qk.admin('reporting'), queryFn: () => api.getReporting() });
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<ReportingKeyCreated | null>(null);
  const [confirm, setConfirm] = useState<{ key: ReportingKey; action: 'revoke' | 'delete' } | null>(null);
  const [dataset, setDataset] = useState<ReportingDataset | null>(null);
  const done = () => void client.invalidateQueries({ queryKey: qk.admin('reporting') });
  const act = useMutation({
    mutationFn: (c: { key: ReportingKey; action: 'revoke' | 'delete' }) => (c.action === 'revoke' ? api.revokeReportingKey(c.key.id).then(() => undefined) : api.deleteReportingKey(c.key.id)),
    onSuccess: (_, c) => {
      toast.show(c.action === 'revoke' ? `Key “${c.key.name}” revoked. It no longer reads anything.` : `Key “${c.key.name}” removed from the list.`);
      setConfirm(null);
      done();
    },
    onError: (e) => toast.error(e),
  });

  if (overview.isLoading) return <Loading label="Loading the reporting API" />;
  if (overview.isError || !overview.data) return <Failed onRetry={() => void overview.refetch()} />;
  const o = overview.data;
  const origin = typeof window === 'undefined' ? '' : window.location.origin;

  const keyColumns: Column<ReportingKey>[] = [
    {
      key: 'name',
      header: 'Name',
      className: 'cell-wide',
      render: (k) => (
        <span className="stack" style={{ gap: 2 }}>
          <strong>{k.name}</strong>
          <code className="caption">{k.prefix}…</code>
        </span>
      ),
    },
    { key: 'sites', header: 'Sites', render: (k) => (k.siteCodes.length === 0 ? 'All sites' : k.siteCodes.join(', ')) },
    {
      key: 'status',
      header: 'Status',
      render: (k) => (
        <Pill small tone={KEY_TONE[k.status]}>
          {k.status}
        </Pill>
      ),
    },
    // Dates may break between date and time, and the creator goes under the date, so the keys fit
    // beside the settings menu at 1280 px without the page scrolling sideways (A6).
    { key: 'expires', header: 'Valid until', render: (k) => (k.expiresAt ? formatDateTime(k.expiresAt) : 'No expiry') },
    { key: 'used', header: 'Last used', render: (k) => formatDateTime(k.lastUsedAt, 'Never') },
    {
      key: 'created',
      header: 'Created',
      render: (k) => (
        <span className="cell-stack">
          <span>{formatDateTime(k.createdAt)}</span>
          {k.createdByName ? <span className="caption">{k.createdByName}</span> : null}
        </span>
      ),
    },
    {
      key: 'actions',
      header: '',
      className: 'nowrap',
      render: (k) =>
        k.status === 'Active' ? (
          <Button variant="ghost" size="sm" onClick={() => setConfirm({ key: k, action: 'revoke' })}>
            Revoke
          </Button>
        ) : (
          <Button variant="ghost" size="sm" icon="trash" onClick={() => setConfirm({ key: k, action: 'delete' })}>
            Delete
          </Button>
        ),
    },
  ];
  const datasetColumns: Column<ReportingDataset>[] = [
    { key: 'name', header: 'Dataset', className: 'nowrap', render: (d) => <code>{d.name}</code> },
    { key: 'description', header: 'What it holds', className: 'cell-wide', render: (d) => d.description },
    { key: 'date', header: 'Date filter on', className: 'nowrap', render: (d) => (d.dateColumn ? <code>{d.dateColumn}</code> : '–') },
    { key: 'columns', header: 'Columns', className: 'num', render: (d) => d.columns.length },
  ];

  return (
    <>
      <Card pad>
        <CardTitle
          action={
            <Button size="md" icon="plus" onClick={() => setCreating(true)}>
              New key
            </Button>
          }
        >
          Reporting API
        </CardTitle>
        <p className="muted settings-intro">
          A read-only API for Power BI and other reporting tools: flat tables of inspections, defects, CAPAs, NCRs, complaints, self-inspections and monthly supplier scores, as JSON or CSV. Each tool
          signs in with its own API key; a key reads only the sites it was made for. The Power Query files and the model description for IT are in <code>docs/powerbi/</code> in the repository.
        </p>
        {o.keys.length === 0 ? (
          <EmptyState compact title="No API keys yet" text="Make a key for each report or tool, so you can revoke one without stopping the others." />
        ) : (
          <PagedTable tableId="admin-reporting-keys" caption="Reporting API keys" columns={keyColumns} rows={o.keys} rowKey={(k) => k.id} />
        )}
      </Card>

      <Card pad>
        <CardTitle>How to connect</CardTitle>
        <dl className="capa-facts">
          <div className="capa-facts__wide">
            <dt>Address</dt>
            <dd>
              <code>
                {origin}
                {o.basePath}/&#123;dataset&#125;
              </code>
            </dd>
          </div>
          <div className="capa-facts__wide">
            <dt>API key</dt>
            <dd>
              In the header <code>X-Api-Key</code>, or as <code>?api_key=</code> when Power BI stores it as the data source credential (then it is not saved in the report file).
            </dd>
          </div>
          <div className="capa-facts__wide">
            <dt>Filters and paging</dt>
            <dd>
              <code>from</code> and <code>to</code> (yyyy-MM-dd, on the dataset&apos;s date column), <code>site</code> (a site code), <code>page</code> and <code>pageSize</code> (default{' '}
              {formatNumber(o.defaultPageSize, 0)}, at most {formatNumber(o.maxPageSize, 0)}), <code>format=csv</code> for CSV. The answer says the <code>total</code> and the <code>nextPage</code>.
            </dd>
          </div>
        </dl>
      </Card>

      <Card pad>
        <CardTitle>Datasets</CardTitle>
        <p className="caption">Open a dataset to see its columns.</p>
        <PagedTable tableId="admin-reporting-datasets" caption="Reporting datasets" columns={datasetColumns} rows={o.datasets} rowKey={(d) => d.name} onRowClick={setDataset} />
      </Card>

      {creating ? (
        <NewKeyDialog
          onClose={() => setCreating(false)}
          onCreated={(c) => {
            setCreating(false);
            setCreated(c);
            done();
          }}
        />
      ) : null}
      {created ? <KeyCreatedDialog created={created} onClose={() => setCreated(null)} /> : null}
      {dataset ? <DatasetDialog dataset={dataset} onClose={() => setDataset(null)} /> : null}
      {confirm ? (
        <Modal
          title={confirm.action === 'revoke' ? `Revoke “${confirm.key.name}”?` : `Delete “${confirm.key.name}”?`}
          onClose={() => setConfirm(null)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirm(null)}>
                Cancel
              </Button>
              <Button variant="danger" loading={act.isPending} onClick={() => act.mutate(confirm)}>
                {confirm.action === 'revoke' ? 'Revoke key' : 'Delete key'}
              </Button>
            </>
          }
        >
          <p>
            {confirm.action === 'revoke'
              ? 'Reports that use this key stop refreshing at once. This cannot be undone; make a new key if you need one again.'
              : 'The key is removed from the list. Its history stays in the audit log.'}
          </p>
        </Modal>
      ) : null}
    </>
  );
}

function NewKeyDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (c: ReportingKeyCreated) => void }) {
  const api = useApi();
  const toast = useToast();
  const { sites } = useLookups();
  const [name, setName] = useState('');
  const [siteIds, setSiteIds] = useState<Id[]>([]);
  const [expiry, setExpiry] = useState('365');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const create = useMutation({
    mutationFn: () => api.createReportingKey({ name: name.trim(), siteIds, expiresInDays: expiry === 'never' ? null : Number(expiry) }),
    onSuccess: onCreated,
    onError: (e) => {
      const f = fieldErrors(e);
      setErrors(f);
      if (Object.keys(f).length === 0) toast.error(e);
    },
  });
  return (
    <Modal
      title="New API key"
      onClose={onClose}
      onSubmit={() => create.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={create.isPending}>
            Make key
          </Button>
        </>
      }
    >
      <div className="stack">
        <Field label="Name" hint="What uses the key, e.g. “Power BI – group quality report”." error={errors.name}>
          {(p) => <TextInput {...p} maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <fieldset className="field user-checks">
          <legend className="field__label">Sites</legend>
          <span className="field__hint">None ticked: every site. The key reads only these sites&apos; records.</span>
          <div className="user-checks__sites">
            {sites.map((s) => (
              <label key={s.id} className="check">
                <input type="checkbox" checked={siteIds.includes(s.id)} onChange={(e) => setSiteIds(e.target.checked ? [...siteIds, s.id] : siteIds.filter((x) => x !== s.id))} />
                {s.code} · {s.name}
              </label>
            ))}
          </div>
          {errors.siteIds ? (
            <span className="field__error" role="alert">
              {errors.siteIds}
            </span>
          ) : null}
        </fieldset>
        <Field label="Valid for" error={errors.expiresInDays}>
          {(p) => <Select {...p} options={EXPIRY_OPTIONS} value={expiry} onChange={(e) => setExpiry(e.target.value)} />}
        </Field>
      </div>
    </Modal>
  );
}

function KeyCreatedDialog({ created, onClose }: { created: ReportingKeyCreated; onClose: () => void }) {
  const toast = useToast();
  const copy = () => {
    void navigator.clipboard?.writeText(created.secret).then(
      () => toast.show('Key copied.'),
      () => toast.show('Copy did not work; select the key and copy it.'),
    );
  };
  return (
    <Modal
      title="Copy the key now"
      subtitle={created.key.name}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" icon="copy" onClick={copy}>
            Copy
          </Button>
          <Button onClick={onClose}>Done</Button>
        </>
      }
    >
      <div className="stack">
        <p>
          This is the only time the whole key is shown. DAFA Quality keeps only a fingerprint of it. Store it in Power BI as the data source credential (or in a password safe), not in an e-mail or a
          report file.
        </p>
        <div className="secret-status">
          <code className="code-input" aria-label="API key">
            {created.secret}
          </code>
        </div>
        <p className="caption">
          Reads {created.key.siteCodes.length === 0 ? 'every site' : created.key.siteCodes.join(', ')}; {created.key.expiresAt ? `valid until ${formatDateTime(created.key.expiresAt)}` : 'no expiry'}.
        </p>
      </div>
    </Modal>
  );
}

function DatasetDialog({ dataset, onClose }: { dataset: ReportingDataset; onClose: () => void }) {
  const columns: Column<ReportingDataset['columns'][number]>[] = [
    { key: 'name', header: 'Column', className: 'nowrap', render: (c) => <code>{c.name}</code> },
    { key: 'type', header: 'Type', className: 'nowrap', render: (c) => c.type },
    { key: 'description', header: 'Meaning', className: 'cell-wide', render: (c) => c.description || '–' },
  ];
  return (
    <Modal
      wide
      title={dataset.name}
      subtitle={dataset.description}
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <PagedTable tableId="admin-reporting-columns" caption={`Columns of ${dataset.name}`} columns={columns} rows={dataset.columns} rowKey={(c) => c.name} />
    </Modal>
  );
}

// ----- AI assistance -----

const AI_PROVIDER: Record<AiAdmin['provider'], string> = { None: 'Not set up', AzureOpenAI: 'Azure OpenAI', Anthropic: 'Anthropic', Demo: 'Demo provider (canned examples)' };

/** Admin: Settings › AI assistance: off until an AI service is set up on the server and switched on here. */
export function AiSection() {
  const api = useApi();
  const status = useQuery({ queryKey: qk.admin('ai'), queryFn: () => api.getAiAdmin() });
  if (status.isLoading) return <Loading label="Loading AI assistance" />;
  if (status.isError || !status.data) return <Failed onRetry={() => void status.refetch()} />;
  return <AiForm key={JSON.stringify(status.data)} data={status.data} />;
}

function AiForm({ data }: { data: AiAdmin }) {
  const api = useApi();
  const toast = useToast();
  const client = useQueryClient();
  const [form, setForm] = useState<AiSettingsInput>({ enabled: data.enabled, defectSuggestions: data.defectSuggestions, rootCauseSuggestions: data.rootCauseSuggestions });
  const [result, setResult] = useState<AiTestResult | null>(null);
  const save = useMutation({
    mutationFn: () => api.saveAiSettings(form),
    onSuccess: (d) => {
      toast.show(d.enabled ? 'AI assistance is on.' : 'AI assistance is off.');
      client.setQueryData(qk.admin('ai'), d);
      void client.invalidateQueries({ queryKey: ['ai'] });
    },
    onError: (e) => toast.error(e),
  });
  const test = useMutation({ mutationFn: () => api.testAi(), onSuccess: setResult, onError: (e) => toast.error(e) });
  const set = (patch: Partial<AiSettingsInput>) => setForm((f) => ({ ...f, ...patch }));
  const tone = !data.configured ? 'gray' : data.enabled ? (data.demo ? 'amber' : 'green') : 'gray';
  const label = !data.configured ? 'Not set up' : data.enabled ? (data.demo ? 'On (demo)' : 'On') : 'Off';

  return (
    <>
      <Card pad>
        <CardTitle action={<Pill tone={tone}>{label}</Pill>}>AI assistance</CardTitle>
        <p className="muted settings-intro">
          Suggests a defect type from what the inspector writes, and a 5-why chain, root cause and actions on a CAPA or 8D. Suggestions are proposals: nothing is filled in until a user chooses it, and
          the audit log records each suggestion that is accepted. Only the text needed for the suggestion is sent (the description, the item, the defect catalogue or the CAPA&apos;s facts), never
          names or e-mail addresses. Supplier users never see AI assistance.
        </p>
        <div className="stack integration-body">
          <Problems problems={data.problems} />
          <dl className="capa-facts">
            <div>
              <dt>AI service</dt>
              <dd>{AI_PROVIDER[data.provider]}</dd>
            </div>
            {data.endpoint ? (
              <div>
                <dt>Endpoint</dt>
                <dd>
                  <code>{data.endpoint}</code>
                </dd>
              </div>
            ) : null}
            {data.model ? (
              <div>
                <dt>Model or deployment</dt>
                <dd>
                  <code>{data.model}</code>
                </dd>
              </div>
            ) : null}
            {data.provider === 'AzureOpenAI' || data.provider === 'Anthropic' ? (
              <div>
                <dt>API key</dt>
                <dd>
                  {data.keyConfigured ? (
                    <Pill small tone="green">
                      Set on the server
                    </Pill>
                  ) : (
                    <Pill small tone="red">
                      Not set
                    </Pill>
                  )}
                </dd>
              </div>
            ) : null}
            <div>
              <dt>Accepted suggestions, last 30 days</dt>
              <dd>{formatNumber(data.acceptedLast30Days, 0)}</dd>
            </div>
          </dl>
          {data.demo ? (
            <p className="caption">
              Demo provider: the suggestions are canned examples made in the app itself, and nothing is sent anywhere. Users see them marked as demo. It is available only on the test site.
            </p>
          ) : null}
          {!data.configured ? (
            <EmptyState
              compact
              title="No AI service is set up"
              text="AI assistance stays hidden, and nothing is sent anywhere. The IT partner can set up Azure OpenAI or Anthropic as described in the runbook; then switch it on here."
            />
          ) : (
            <form
              className="stack notify-form"
              onSubmit={(e) => {
                e.preventDefault();
                save.mutate();
              }}
            >
              <label className="check">
                <input type="checkbox" checked={form.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
                <strong>Offer AI suggestions to DAFA users</strong>
              </label>
              <fieldset className="notify-group" disabled={!form.enabled}>
                <legend className="h3">Suggestions</legend>
                <label className="check">
                  <input type="checkbox" checked={form.defectSuggestions} onChange={(e) => set({ defectSuggestions: e.target.checked })} />
                  Defect type, when a defect is logged
                </label>
                <label className="check">
                  <input type="checkbox" checked={form.rootCauseSuggestions} onChange={(e) => set({ rootCauseSuggestions: e.target.checked })} />
                  Root cause (5 whys) and actions on a CAPA or 8D
                </label>
              </fieldset>
              <div className="settings-actions">
                <Button type="submit" loading={save.isPending}>
                  Save
                </Button>
              </div>
            </form>
          )}
        </div>
      </Card>
      {data.configured ? (
        <Card pad>
          <CardTitle>Test the AI service</CardTitle>
          <p className="muted settings-intro">Sends a one-word test request (no quality data) and shows whether the service answered and how fast.</p>
          <div className="stack" style={{ gap: 8 }}>
            <div>
              <Button variant="secondary" size="md" icon="link" loading={test.isPending} onClick={() => test.mutate()}>
                Test the AI service
              </Button>
            </div>
            {result ? (
              <p className={`test-result ${result.ok ? 'test-result--ok' : 'test-result--bad'}`} role="status">
                {result.message}
              </p>
            ) : null}
          </div>
        </Card>
      ) : null}
    </>
  );
}
