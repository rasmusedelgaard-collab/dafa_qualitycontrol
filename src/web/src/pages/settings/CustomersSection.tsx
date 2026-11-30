// Admin: Settings › Customers (round 3, batch B). The customer list of each site, synced from the
// ERP (SQL) or Power BI like the other master data, read only here. Complaints pick their customer
// from it; a complaint typed before the list is linked when its name matches one customer of its
// site. English, like the other admin screens.
import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import type { Customer } from '../../api/types';
import { qk, useApi, useSites } from '../../app/context';
import { Card, CardTitle, ChipSelect, EmptyState, ErrorState, Pager, Pill, SkeletonRows, Table, TextInput, usePaging, type Column } from '../../components';
import { formatDateTime } from '../../lib/dates';
import { ORIGIN_LABEL } from '../../lib/format';
import { useDebouncedValue } from '../../lib/useDebouncedValue';
import { SyncNotice } from './MasterDataSections';

export function CustomersSection() {
  const api = useApi();
  const sites = useSites();
  const [q, setQ] = useState('');
  const [siteId, setSite] = useState<string | undefined>();
  const [activeFilter, setActive] = useState<string | undefined>();
  const search = useDebouncedValue(q.trim());
  const query = { q: search || undefined, siteId, active: activeFilter === undefined ? undefined : activeFilter === 'true' };
  const paging = usePaging('admin-customers', JSON.stringify(query));
  const list = useQuery({
    queryKey: qk.customers('admin', query, paging.page, paging.pageSize),
    queryFn: () => api.getCustomers({ ...query, page: paging.page, pageSize: paging.pageSize }),
    placeholderData: keepPreviousData,
  });
  const status = (c: Customer) => <Pill tone={c.isActive ? 'green' : 'gray'}>{c.isActive ? 'Active' : 'Inactive'}</Pill>;
  const columns: Column<Customer>[] = [
    { key: 'number', header: 'Customer number', className: 'nowrap', render: (c) => c.number },
    { key: 'name', header: 'Name', className: 'cell-wide', render: (c) => c.name },
    { key: 'site', header: 'Site', render: (c) => c.siteCode },
    { key: 'country', header: 'Country', render: (c) => c.country ?? '–' },
    { key: 'active', header: 'Status', render: status },
    { key: 'source', header: 'Source', render: (c) => ORIGIN_LABEL[c.source] },
    { key: 'synced', header: 'Synced', className: 'nowrap col-optional', render: (c) => (c.syncedAt ? formatDateTime(c.syncedAt) : '–') },
  ];
  const data = list.data;
  const filtered = !!(search || siteId || activeFilter);
  return (
    <Card pad>
      <CardTitle>Customers</CardTitle>
      <p className="muted settings-intro">
        The customers of each site, from the ERP or Power BI (set up under <Link to="/settings/data-sync">Data sync</Link>). A complaint picks its customer from its site&apos;s list. Complaints logged with a typed name are linked when the name matches exactly one customer of the site, at start-up and after
        each sync; the rest show &quot;Not in customer list&quot; until someone chooses the customer. <Link to="/complaints?linked=false&amp;status=all">Complaints not linked</Link>
      </p>
      <SyncNotice entity="Customers" />
      <div className="toolbar">
        <TextInput type="search" className="toolbar__search" aria-label="Search customers" placeholder="Search number or name" value={q} onChange={(e) => setQ(e.target.value)} />
        {sites.length > 1 ? <ChipSelect label="Site" options={sites.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))} value={siteId} onChange={(v) => setSite(v || undefined)} /> : null}
        <ChipSelect
          label="Status"
          options={[
            { value: 'true', label: 'Active' },
            { value: 'false', label: 'Inactive' },
          ]}
          value={activeFilter}
          onChange={(v) => setActive(v || undefined)}
        />
      </div>
      {list.isLoading ? (
        <SkeletonRows rows={6} label="Loading customers" />
      ) : list.isError ? (
        <ErrorState onRetry={() => void list.refetch()} />
      ) : !data || data.items.length === 0 ? (
        <EmptyState compact title={filtered ? 'No customers match the filters' : 'No customers yet'} text={filtered ? undefined : 'Set up the customer query or Power BI table under Data sync and run a sync.'} />
      ) : (
        <>
          <div className="hide-phone">
            <Table caption="Customers" columns={columns} rows={data.items} rowKey={(c) => c.id} />
          </div>
          <ul className="inspection-cards show-phone" aria-label="Customers">
            {data.items.map((c) => (
              <li key={c.id}>
                <div className="inspection-card audit-card">
                  <span className="inspection-card__top">
                    <strong>{c.number}</strong>
                    {status(c)}
                  </span>
                  <span className="audit-card__text">{c.name}</span>
                  <span className="caption">{[c.siteCode, c.country, ORIGIN_LABEL[c.source]].filter(Boolean).join(' · ')}</span>
                </div>
              </li>
            ))}
          </ul>
          <Pager total={data.total} paging={paging} label="Customers" />
        </>
      )}
    </Card>
  );
}
