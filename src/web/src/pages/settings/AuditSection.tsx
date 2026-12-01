// Admin: Settings › Audit log (T20). Search and filters, paging, detail with before/after and a
// link to the entity, CSV export. English, like the other admin screens. Read-only: the API has no
// way to change or delete audit events (only the retention job removes old ones).
import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import type { AuditEvent, AuditQuery } from '../../api/types';
import { qk, useApi, useLookups } from '../../app/context';
import { Button, Card, CardTitle, ChipSelect, ClearFilters, FilterBar, EmptyState, ErrorState, Modal, Pager, Pill, SkeletonRows, Table, TextInput, usePaging, useToast, type Column } from '../../components';
import { filtersSet } from '../../lib/urlFilters';
import { formatDateTime } from '../../lib/dates';
import { saveBlob } from '../../lib/format';
import { auditEntityLink } from './adminRules';
import { useDebouncedValue } from '../../lib/useDebouncedValue';

/** "InspectionType" → "Inspection type", "Capa" → "CAPA", "AuditLog" → "Audit log". */
function typeName(t: string): string {
  if (t === 'Capa') return 'CAPA';
  const words = t.replace(/([a-z])([A-Z])/g, '$1 $2');
  return words.charAt(0) + words.slice(1).toLowerCase();
}

/** "Inspection QC-2026-00012", "Retention", "User Former user 3". */
function entityText(e: AuditEvent): string {
  const t = typeName(e.entityType);
  // CAPA numbers already say CAPA.
  if (e.entityLabel && e.entityType === 'Capa' && e.entityLabel.startsWith('CAPA-')) return e.entityLabel;
  return e.entityLabel ? `${t} ${e.entityLabel}` : t;
}

/** UTC time as stored, e.g. 2026-11-30 14:05:09 UTC. */
function utc(iso: string): string {
  return `${iso.slice(0, 19).replace('T', ' ')} UTC`;
}

/** The screen shows today and the 30 days before (the server enforces it); the export takes any range. */
const SCREEN_DAYS = 30;
function earliestDate(): string {
  return new Date(Date.parse(new Date().toISOString().slice(0, 10) + 'T00:00:00Z') - SCREEN_DAYS * 86_400_000).toISOString().slice(0, 10);
}

/** Settings › Audit log. */
export function AuditSection() {
  const api = useApi();
  const toast = useToast();
  const { sites } = useLookups();
  const [params] = useSearchParams();
  // Links (e.g. from the detail) can open the log filtered to one entity: ?entityType=&entityId=.
  const [filters, setFilters] = useState<AuditQuery>(() => ({
    entityType: params.get('entityType') || undefined,
    entityId: params.get('entityId') || undefined,
  }));
  const [q, setQ] = useState('');
  const [reference, setReference] = useState('');
  const search = useDebouncedValue(q.trim());
  const ref = useDebouncedValue(reference.trim());
  const query: AuditQuery = { ...filters, q: search || undefined, reference: ref || undefined };
  // Back to page 1 whenever the filters change.
  const paging = usePaging('audit', JSON.stringify(query));
  const [shown, setShown] = useState<AuditEvent | null>(null);

  const list = useQuery({
    queryKey: qk.admin('audit', query, paging.page, paging.pageSize),
    queryFn: () => api.getAudit({ ...query, page: paging.page, pageSize: paging.pageSize }),
    placeholderData: keepPreviousData,
  });
  const options = useQuery({ queryKey: qk.admin('audit-options'), queryFn: () => api.getAuditOptions() });
  const [exporting, setExporting] = useState(false);
  const exportCsv = useMutation({
    mutationFn: (range: { from?: string; to?: string }) => api.exportAudit({ ...query, from: range.from, to: range.to }),
    onSuccess: (f) => {
      saveBlob(f.blob, f.fileName);
      setExporting(false);
    },
    onError: (e) => toast.error(e),
  });
  const earliest = earliestDate();
  const set = (patch: Partial<AuditQuery>) => setFilters((f) => ({ ...f, ...patch }));
  const filtered = Object.values(query).some((v) => v !== undefined && v !== '');
  const clear = () => {
    setFilters({});
    setQ('');
    setReference('');
  };

  const columns: Column<AuditEvent>[] = [
    { key: 'at', header: 'When', className: 'nowrap', render: (a) => formatDateTime(a.at) },
    { key: 'user', header: 'Who', render: (a) => a.userName },
    { key: 'site', header: 'Site', render: (a) => a.siteCode ?? '–' },
    {
      key: 'entity',
      header: 'What',
      render: (a) => (
        <span className="stack" style={{ gap: 2 }}>
          <strong>{a.action}</strong>
          <span className="caption">{entityText(a)}</span>
        </span>
      ),
    },
    {
      key: 'text',
      header: 'Details',
      className: 'cell-wide',
      render: (a) => (
        <span className="audit-text">
          {a.text}
          {a.changes.length > 0 ? (
            <Pill small tone="blue">
              {a.changes.length === 1 ? '1 change' : `${a.changes.length} changes`}
            </Pill>
          ) : null}
        </span>
      ),
    },
  ];

  const data = list.data;

  return (
    <>
      <Card pad>
        <CardTitle
          action={
            <Button variant="secondary" size="md" icon="download" onClick={() => setExporting(true)}>
              Export CSV
            </Button>
          }
        >
          Audit log
        </CardTitle>
        <p className="muted settings-intro">
          Every change, approval, sign-in, user change and retention run, newest first. <strong>This screen shows the last {SCREEN_DAYS} days.</strong> Older entries are kept: export a CSV with any date range to see them. Entries cannot be changed or
          deleted; the data retention rules remove them only after their retention period. Times are shown in your time zone and exported in UTC (at most 10,000 rows per export).
        </p>
        <div className="toolbar">
          <TextInput type="search" className="toolbar__search" aria-label="Search the details" placeholder="Search details, user or action" value={q} onChange={(e) => setQ(e.target.value)} />
          <TextInput type="search" className="toolbar__search audit-ref" aria-label="Reference" placeholder="Reference, e.g. QC-2026-00012" value={reference} onChange={(e) => setReference(e.target.value)} />
        </div>
        <FilterBar
          active={filtersSet(filters)}
          aside={
            <ClearFilters active={filtered} onClear={clear} label="Clear filters" />
          }
        >
          <label className="date-filter">
            <span>From</span>
            <input
              type="date"
              className="input input--sm"
              aria-label="From"
              min={earliest}
              value={filters.from ?? earliest}
              onChange={(e) => set({ from: e.target.value && e.target.value > earliest ? e.target.value : undefined })}
            />
          </label>
          <label className="date-filter">
            <span>To</span>
            <input type="date" className="input input--sm" aria-label="To" min={earliest} value={filters.to ?? ''} onChange={(e) => set({ to: e.target.value || undefined })} />
          </label>
          <ChipSelect label="User" options={options.data?.users ?? []} value={filters.userId} onChange={(v) => set({ userId: v || undefined })} />
          <ChipSelect label="Action" options={(options.data?.actions ?? []).map((a) => ({ value: a, label: a }))} value={filters.action} onChange={(v) => set({ action: v || undefined })} />
          <ChipSelect
            label="Entity type"
            options={(options.data?.entityTypes ?? []).map((a) => ({ value: a, label: typeName(a) }))}
            value={filters.entityType}
            onChange={(v) => set({ entityType: v || undefined, entityId: undefined })}
          />
          <ChipSelect label="Site" options={sites.map((s) => ({ value: s.id, label: s.code }))} value={filters.siteId} onChange={(v) => set({ siteId: v || undefined })} />
          {filters.entityId ? (
            <Button variant="secondary" size="sm" icon="x" onClick={() => set({ entityId: undefined })}>
              One entity only
            </Button>
          ) : null}
          {/* An English admin screen, like the rest of the audit log. */}
        </FilterBar>
        {list.isLoading ? (
          <SkeletonRows rows={6} label="Loading the audit log" />
        ) : list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : !data || data.items.length === 0 ? (
          <EmptyState compact title={filtered ? 'No entries match the filters' : `Nothing recorded in the last ${SCREEN_DAYS} days`} text="Older entries are in the CSV export." />
        ) : (
          <>
            <div className="hide-phone">
              <Table caption="Audit log" columns={columns} rows={data.items} rowKey={(a) => a.id} onRowClick={setShown} />
            </div>
            <ul className="inspection-cards show-phone" aria-label="Audit log">
              {data.items.map((a) => (
                <li key={a.id}>
                  <button type="button" className="inspection-card audit-card" onClick={() => setShown(a)}>
                    <span className="inspection-card__top">
                      <strong>{a.action}</strong>
                      {a.siteCode ? (
                        <Pill small tone="gray">
                          {a.siteCode}
                        </Pill>
                      ) : null}
                      {a.changes.length > 0 ? (
                        <Pill small tone="blue">
                          {a.changes.length === 1 ? '1 change' : `${a.changes.length} changes`}
                        </Pill>
                      ) : null}
                    </span>
                    <span className="audit-card__text">{a.text}</span>
                    <span className="caption">{[formatDateTime(a.at), a.userName, entityText(a)].join(' · ')}</span>
                  </button>
                </li>
              ))}
            </ul>
            <Pager total={data.total} paging={paging} label="Audit log" />
          </>
        )}
      </Card>
      {exporting ? <ExportDialog from={filters.from} to={filters.to} busy={exportCsv.isPending} onExport={(range) => exportCsv.mutate(range)} onClose={() => setExporting(false)} /> : null}
      {shown ? (
        <AuditDetail
          event={shown}
          onClose={() => setShown(null)}
          onShowAll={() => {
            set({ entityType: shown.entityType, entityId: shown.entityId ?? undefined });
            setShown(null);
          }}
        />
      ) : null}
    </>
  );
}

/** The export takes any date range (the screen only the last 30 days); the other filters on screen apply too. */
function ExportDialog({ from: initialFrom, to: initialTo, busy, onExport, onClose }: { from?: string; to?: string; busy: boolean; onExport: (range: { from?: string; to?: string }) => void; onClose: () => void }) {
  const [from, setFrom] = useState(initialFrom ?? '');
  const [to, setTo] = useState(initialTo ?? '');
  const bad = from && to && from > to;
  return (
    <Modal
      title="Export the audit log"
      subtitle="Any date range; the other filters on screen apply too."
      onClose={onClose}
      onSubmit={() => {
        if (!bad) onExport({ from: from || undefined, to: to || undefined });
      }}
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" icon="download" loading={busy} disabled={!!bad}>
            Export CSV
          </Button>
        </>
      }
    >
      <div className="form-grid">
        <label className="field">
          <span className="field__label">From</span>
          <input type="date" className="input" aria-label="Export from" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="field">
          <span className="field__label">To</span>
          <input type="date" className="input" aria-label="Export to" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>
      {bad ? (
        <p className="field__error" role="alert">
          The start date is after the end date.
        </p>
      ) : (
        <p className="caption">Leave both empty to export everything that is kept (at most 10,000 rows, newest first).</p>
      )}
    </Modal>
  );
}

function AuditDetail({ event: a, onClose, onShowAll }: { event: AuditEvent; onClose: () => void; onShowAll: () => void }) {
  const link = auditEntityLink(a);
  return (
    <Modal
      wide
      title={a.action}
      subtitle={`${formatDateTime(a.at)} · ${a.userName}`}
      onClose={onClose}
      footer={
        <>
          {a.entityId ? (
            <Button variant="secondary" onClick={onShowAll}>
              All entries for this {a.entityType === 'Capa' ? 'CAPA' : typeName(a.entityType).toLowerCase()}
            </Button>
          ) : null}
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      <dl className="audit-facts">
        <dt>Time</dt>
        <dd>
          {formatDateTime(a.at)} <span className="caption">({utc(a.at)})</span>
        </dd>
        <dt>User</dt>
        <dd>{a.userName}</dd>
        <dt>Site</dt>
        <dd>{a.siteCode ?? '–'}</dd>
        <dt>Entity</dt>
        <dd>
          {link ? (
            <Link to={link} onClick={onClose}>
              {entityText(a)}
            </Link>
          ) : (
            entityText(a)
          )}
          {a.entityId && !a.entityExists ? <span className="caption"> (no longer exists)</span> : null}
        </dd>
        {a.entityId ? (
          <>
            <dt>Entity id</dt>
            <dd className="audit-id">{a.entityId}</dd>
          </>
        ) : null}
      </dl>
      <h3 className="h3">Details</h3>
      <p className="audit-detail-text">{a.text}</p>
      {a.changes.length > 0 ? (
        <>
          <h3 className="h3">Before and after</h3>
          <div className="table-wrap">
            <table className="table audit-changes">
              <caption className="sr-only">Before and after</caption>
              <thead>
                <tr>
                  <th scope="col">Field</th>
                  <th scope="col">Before</th>
                  <th scope="col">After</th>
                </tr>
              </thead>
              <tbody>
                {a.changes.map((c, i) => (
                  <tr key={`${c.field}-${i}`}>
                    <td>{c.field}</td>
                    <td>{c.before ?? <span className="muted">empty</span>}</td>
                    <td>{c.after ?? <span className="muted">empty</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <p className="caption">No before/after values were recorded for this entry.</p>
      )}
    </Modal>
  );
}
