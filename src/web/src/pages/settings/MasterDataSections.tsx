// Admin: Settings › Items, Data sync and Power BI (Release 4, B3–B5 and B7). Items, product types
// and suppliers can be kept by hand or synced from the ERP (SQL) or a Power BI dataset. A sync adds
// and updates rows by their key and never deletes: rows the source no longer has are set inactive.
// English, like the other admin screens.
import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import type { Item, MasterDataEntity, MasterDataStatus, MasterDataSync, PowerBiSettingsInput, SyncSource } from '../../api/types';
import { qk, useApi, useLookups } from '../../app/context';
import { Button, Card, CardTitle, ChipSelect, EmptyState, ErrorState, Field, Modal, Pager, Pill, Select, SkeletonRows, Table, Textarea, TextInput, usePaging, useToast, type Column } from '../../components';
import { formatDateTime } from '../../lib/dates';
import { ORIGIN_LABEL } from '../../lib/format';
import { fieldErrors } from '../../lib/errors';
import { useText } from '../../i18n';
import { LinkedDocuments } from './LinkedDocuments';
import { useDebouncedValue } from '../../lib/useDebouncedValue';

const SOURCE_LABEL: Record<SyncSource, string> = { None: 'Kept here', Sql: 'ERP SQL', PowerBi: 'Power BI' };
const ENTITY_LABEL: Record<MasterDataEntity, string> = { Items: 'Items', ProductTypes: 'Product types', Suppliers: 'Suppliers', Customers: 'Customers' };
const ENTITIES: MasterDataEntity[] = ['Items', 'ProductTypes', 'Suppliers', 'Customers'];

function scheduleLabel(hours: number): string {
  if (hours === 0) return 'Only when I press Sync now';
  if (hours === 1) return 'Every hour';
  if (hours === 24) return 'Once a day';
  if (hours === 168) return 'Once a week';
  return `Every ${hours} hours`;
}

/** The master data settings and run status (shared by the three subpages). */
function useMasterData() {
  const api = useApi();
  return useQuery({ queryKey: qk.admin('master-data'), queryFn: () => api.getMasterData() });
}

function useMasterDataMutation<T>(fn: (value: T) => Promise<MasterDataSync>, message: string | ((saved: MasterDataSync) => string)) {
  const client = useQueryClient();
  const toast = useToast();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const mutation = useMutation({
    mutationFn: fn,
    onSuccess: async (saved) => {
      setErrors({});
      client.setQueryData(qk.admin('master-data'), saved);
      // A sync changes items, product types, suppliers and customers (and links complaints).
      await Promise.all([
        client.invalidateQueries({ queryKey: qk.lookups }),
        client.invalidateQueries({ queryKey: qk.admin('items') }),
        client.invalidateQueries({ queryKey: qk.customers() }),
        client.invalidateQueries({ queryKey: qk.complaints() }),
      ]);
      toast.show(typeof message === 'string' ? message : message(saved));
    },
    onError: (e) => {
      const fields = fieldErrors(e);
      setErrors(fields);
      if (Object.keys(fields).length === 0) toast.error(e);
    },
  });
  return { mutation, errors };
}

/** "Synced from Power BI · last run 30 Nov 2026 14:05: 120 read, 2 new …" for a section's intro. */
export function SyncNotice({ entity }: { entity: MasterDataEntity }) {
  const data = useMasterData();
  const status = data.data?.status.find((s) => s.entity === entity);
  if (!status || status.source === 'None') return null;
  return (
    <div className="sync-notice" role="note">
      <Pill tone="blue">Synced from {SOURCE_LABEL[status.source]}</Pill>
      <span className="caption">
        Change them in the source; new ones cannot be added here. {status.lastRunAt ? `Last run ${formatDateTime(status.lastRunAt)}: ${status.ok ? `${runSummary(status)}.` : `failed. ${sentence(status.error ?? 'Unknown error')}`}` : 'Not synced yet.'}{' '}
        <Link to="/settings/data-sync">Data sync</Link>
      </span>
    </div>
  );
}

/** The text with one full stop at the end. */
const sentence = (text: string) => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

function runSummary(s: MasterDataStatus): string {
  return `${s.read} read, ${s.added} new, ${s.updated} updated, ${s.deactivated} set inactive${s.skipped > 0 ? `, ${s.skipped} skipped` : ''}`;
}

// ----- Items -----

export function ItemsSection() {
  const api = useApi();
  const { productTypes } = useLookups();
  const text = useText();
  const md = useMasterData();
  const [q, setQ] = useState('');
  const [productTypeCode, setType] = useState<string | undefined>();
  const [activeFilter, setActive] = useState<string | undefined>();
  const search = useDebouncedValue(q.trim());
  const query = { q: search || undefined, productTypeCode, active: activeFilter === undefined ? undefined : activeFilter === 'true' };
  const paging = usePaging('admin-items', JSON.stringify(query));
  const [editing, setEditing] = useState<Item | 'new' | null>(null);
  const list = useQuery({
    queryKey: qk.admin('items', query, paging.page, paging.pageSize),
    queryFn: () => api.getItems({ ...query, page: paging.page, pageSize: paging.pageSize }),
    placeholderData: keepPreviousData,
  });
  const synced = (md.data?.items ?? 'None') !== 'None';
  const typeName = (code: string | null) => {
    if (!code) return '–';
    const p = productTypes.find((x) => x.code === code);
    return p ? `${code} · ${text(p.name)}` : code;
  };
  const columns: Column<Item>[] = [
    { key: 'number', header: 'Item number', className: 'nowrap', render: (i) => i.number },
    { key: 'name', header: 'Name', className: 'cell-wide', render: (i) => i.name },
    { key: 'type', header: 'Product type', render: (i) => typeName(i.productTypeCode) },
    { key: 'unit', header: 'Unit', render: (i) => i.unit },
    { key: 'active', header: 'Status', render: (i) => <Pill tone={i.isActive ? 'green' : 'gray'}>{i.isActive ? 'Active' : 'Inactive'}</Pill> },
    { key: 'source', header: 'Source', render: (i) => ORIGIN_LABEL[i.source] },
  ];
  const data = list.data;
  const filtered = !!(search || productTypeCode || activeFilter);
  return (
    <>
      <Card pad>
        <CardTitle
          action={
            synced ? undefined : (
              <Button variant="secondary" size="md" icon="plus" onClick={() => setEditing('new')}>
                Add item
              </Button>
            )
          }
        >
          Items
        </CardTitle>
        <p className="muted settings-intro">The item master: the items on orders, with their product type (which picks the checklist) and unit. Keep it by hand or sync it from the ERP or Power BI.</p>
        <SyncNotice entity="Items" />
        <div className="toolbar">
          <TextInput type="search" className="toolbar__search" aria-label="Search items" placeholder="Search number or name" value={q} onChange={(e) => setQ(e.target.value)} />
          <ChipSelect label="Product type" options={[{ value: '-', label: 'None' }, ...productTypes.map((p) => ({ value: p.code, label: `${p.code} · ${text(p.name)}` }))]} value={productTypeCode} onChange={(v) => setType(v || undefined)} />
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
          <SkeletonRows rows={6} label="Loading items" />
        ) : list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : !data || data.items.length === 0 ? (
          <EmptyState compact title={filtered ? 'No items match the filters' : 'No items yet'} />
        ) : (
          <>
            <div className="hide-phone">
              <Table caption="Items" columns={columns} rows={data.items} rowKey={(i) => i.id} onRowClick={setEditing} />
            </div>
            <ul className="inspection-cards show-phone" aria-label="Items">
              {data.items.map((i) => (
                <li key={i.id}>
                  <button type="button" className="inspection-card audit-card" onClick={() => setEditing(i)}>
                    <span className="inspection-card__top">
                      <strong>{i.number}</strong>
                      <Pill small tone={i.isActive ? 'green' : 'gray'}>
                        {i.isActive ? 'Active' : 'Inactive'}
                      </Pill>
                    </span>
                    <span className="audit-card__text">{i.name}</span>
                    <span className="caption">{[typeName(i.productTypeCode), i.unit, ORIGIN_LABEL[i.source]].join(' · ')}</span>
                  </button>
                </li>
              ))}
            </ul>
            <Pager total={data.total} paging={paging} label="Items" />
          </>
        )}
      </Card>
      {editing ? <ItemEditor item={editing === 'new' ? null : editing} synced={synced} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

function ItemEditor({ item, synced, onClose }: { item: Item | null; synced: boolean; onClose: () => void }) {
  const api = useApi();
  const client = useQueryClient();
  const toast = useToast();
  const { productTypes } = useLookups();
  const text = useText();
  const [number, setNumber] = useState(item?.number ?? '');
  const [name, setName] = useState(item?.name ?? '');
  const [productTypeCode, setType] = useState(item?.productTypeCode ?? '');
  const [unit, setUnit] = useState(item?.unit ?? 'pcs');
  const [isActive, setActive] = useState(item?.isActive ?? true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => api.saveItem(item?.id ?? null, { number, name, productTypeCode: productTypeCode || null, unit, isActive }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: qk.admin('items') });
      toast.show('Item saved.');
      onClose();
    },
    onError: (e) => {
      const fields = fieldErrors(e);
      setErrors(fields);
      if (Object.keys(fields).length === 0) toast.error(e);
    },
  });
  const readOnly = synced;
  return (
    <Modal
      title={item ? `Item ${item.number}` : 'New item'}
      subtitle={readOnly ? `Synced from the source${item?.syncedAt ? ` (last ${formatDateTime(item.syncedAt)})` : ''}: change it there.` : undefined}
      onClose={onClose}
      onSubmit={readOnly ? undefined : () => save.mutate()}
      footer={
        readOnly ? (
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        ) : (
          <>
            <Button variant="secondary" type="button" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending}>
              Save
            </Button>
          </>
        )
      }
    >
      <div className="form-grid">
        <Field label="Item number" error={errors.number}>
          {(p) => <TextInput {...p} value={number} disabled={readOnly} onChange={(e) => setNumber(e.target.value)} />}
        </Field>
        <Field label="Unit" error={errors.unit} hint="E.g. pcs, m, kg, roll.">
          {(p) => <TextInput {...p} value={unit} disabled={readOnly} onChange={(e) => setUnit(e.target.value)} />}
        </Field>
      </div>
      <Field label="Name" error={errors.name}>
        {(p) => <TextInput {...p} value={name} disabled={readOnly} onChange={(e) => setName(e.target.value)} />}
      </Field>
      <Field label="Product type" optional error={errors.productTypeCode}>
        {(p) => <Select {...p} placeholder="None" disabled={readOnly} options={productTypes.map((x) => ({ value: x.code, label: `${x.code} · ${text(x.name)}` }))} value={productTypeCode} onChange={(e) => setType(e.target.value)} />}
      </Field>
      <label className="check">
        <input type="checkbox" checked={isActive} disabled={readOnly} onChange={(e) => setActive(e.target.checked)} />
        Active
      </label>
      {item ? <LinkedDocuments target="Item" targetId={item.id} name={item.number} /> : null}
    </Modal>
  );
}

// ----- Data sync -----

export function DataSyncSection() {
  const md = useMasterData();
  if (md.isLoading) {
    return (
      <Card pad>
        <SkeletonRows rows={4} label="Loading the data sync" />
      </Card>
    );
  }
  if (md.isError || !md.data) {
    return (
      <Card pad>
        <ErrorState onRetry={() => void md.refetch()} />
      </Card>
    );
  }
  return (
    <>
      <SourcesCard key={JSON.stringify([md.data.items, md.data.productTypes, md.data.suppliers, md.data.customers, md.data.scheduleHours])} data={md.data} />
      <StatusCard data={md.data} />
      <SqlCard data={md.data} />
    </>
  );
}

function SourcesCard({ data }: { data: MasterDataSync }) {
  const api = useApi();
  const [items, setItems] = useState<SyncSource>(data.items);
  const [productTypes, setProductTypes] = useState<SyncSource>(data.productTypes);
  const [suppliers, setSuppliers] = useState<SyncSource>(data.suppliers);
  const [customers, setCustomers] = useState<SyncSource>(data.customers);
  const [scheduleHours, setSchedule] = useState(data.scheduleHours);
  const { mutation, errors } = useMasterDataMutation(() => api.saveMasterDataSync({ items, productTypes, suppliers, customers, scheduleHours }), 'Data sync saved.');
  const sourceOptions = (['None', 'Sql', 'PowerBi'] as SyncSource[]).map((s) => ({ value: s, label: s === 'None' ? 'None (by hand)' : SOURCE_LABEL[s] }));
  const pick = (label: string, value: SyncSource, set: (v: SyncSource) => void, field: string) => (
    <Field label={label} error={errors[field]}>
      {(p) => <Select {...p} options={sourceOptions} value={value} onChange={(e) => set(e.target.value as SyncSource)} />}
    </Field>
  );
  return (
    <Card pad>
      <CardTitle>Sync sources</CardTitle>
      <p className="muted settings-intro">
        Where items, product types, suppliers and customers come from. Customers are only ever synced (from each site's ERP): they cannot be kept by hand. A sync adds new rows and updates existing ones by their number or code. It never deletes: a row the source no longer has is set inactive. While a list is synced, it can only be
        changed in the source (product types and suppliers can still be set inactive here). Every run is in the audit log with its counts.
      </p>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          mutation.mutate(undefined);
        }}
      >
        <div className="form-grid">
          {pick('Items', items, setItems, 'items')}
          {pick('Product types', productTypes, setProductTypes, 'productTypes')}
          {pick('Suppliers', suppliers, setSuppliers, 'suppliers')}
          {pick('Customers', customers, setCustomers, 'customers')}
          <Field label="Schedule" error={errors.scheduleHours} hint="The check runs every 15 minutes.">
            {(p) => <Select {...p} options={data.scheduleChoices.map((h) => ({ value: String(h), label: scheduleLabel(h) }))} value={String(scheduleHours)} onChange={(e) => setSchedule(Number(e.target.value))} />}
          </Field>
        </div>
        <div>
          <Button type="submit" loading={mutation.isPending}>
            Save
          </Button>
        </div>
      </form>
    </Card>
  );
}

function StatusCard({ data }: { data: MasterDataSync }) {
  const api = useApi();
  const sync = useMasterDataMutation(
    (entity: MasterDataEntity | undefined) => api.syncMasterData(entity),
    (saved) => {
      const failed = saved.status.filter((s) => s.source !== 'None' && s.ok === false);
      return failed.length === 0 ? 'Sync finished.' : `Sync finished with errors: ${failed.map((s) => ENTITY_LABEL[s.entity]).join(', ')}.`;
    },
  );
  const any = data.status.some((s) => s.source !== 'None');
  return (
    <Card pad>
      <CardTitle
        action={
          any ? (
            <Button variant="secondary" size="md" icon="refresh" loading={sync.mutation.isPending && sync.mutation.variables === undefined} onClick={() => sync.mutation.mutate(undefined)}>
              Sync all now
            </Button>
          ) : undefined
        }
      >
        Last runs
      </CardTitle>
      <ul className="sync-status">
        {data.status.map((s) => (
          <li key={s.entity} className="sync-status__row">
            <div className="sync-status__head">
              <strong>{ENTITY_LABEL[s.entity]}</strong>
              <Pill small tone={s.source === 'None' ? 'gray' : 'blue'}>
                {SOURCE_LABEL[s.source]}
              </Pill>
              {s.ok === true ? (
                <Pill small tone="green">
                  OK
                </Pill>
              ) : s.ok === false ? (
                <Pill small tone="red">
                  Failed
                </Pill>
              ) : null}
            </div>
            {s.source === 'None' ? (
              <p className="caption">Kept by hand. Choose a source above to sync.</p>
            ) : (
              <>
                {s.notConfigured ? (
                  <p className="caption sync-status__warn" role="note">
                    Not ready: {s.notConfigured}
                  </p>
                ) : null}
                <p className="caption">
                  {s.lastRunAt
                    ? `Last run ${formatDateTime(s.lastRunAt)} from ${SOURCE_LABEL[s.lastSource ?? s.source]}: ${s.ok ? `${runSummary(s)}.` : s.error && s.error !== s.notConfigured ? sentence(s.error) : 'failed.'}`
                    : 'Not synced yet.'}{' '}
                  {s.nextRunAt ? `Next run ${formatDateTime(s.nextRunAt)}.` : 'Runs only on demand.'}
                </p>
                <div>
                  <Button variant="secondary" size="sm" icon="refresh" loading={sync.mutation.isPending && sync.mutation.variables === s.entity} onClick={() => sync.mutation.mutate(s.entity)}>
                    Sync {ENTITY_LABEL[s.entity].toLowerCase()} now
                  </Button>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function TestButton({ source }: { source: 'sql' | 'power-bi' }) {
  const api = useApi();
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const toast = useToast();
  const test = useMutation({ mutationFn: () => api.testMasterDataSource(source), onSuccess: setResult, onError: (e) => toast.error(e) });
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div>
        <Button variant="secondary" size="md" icon="link" loading={test.isPending} onClick={() => test.mutate()}>
          Test connection
        </Button>
      </div>
      {result ? (
        <p className={`test-result ${result.ok ? 'test-result--ok' : 'test-result--bad'}`} role="status">
          {result.ok ? 'Connected. ' : 'Failed. '}
          {result.message}
        </p>
      ) : null}
    </div>
  );
}

function SqlCard({ data }: { data: MasterDataSync }) {
  const yes = (v: boolean) => (v ? 'Set' : 'Not set');
  return (
    <Card pad>
      <CardTitle>ERP SQL source</CardTitle>
      <p className="muted settings-intro">
        The connection string and the query per list are server settings (App Service configuration or Key Vault references), like the order source. They are never shown or stored here. The IT partner sets them up as described in
        the runbook.
      </p>
      <dl className="audit-facts sql-facts">
        <dt>Connection (MasterData:Sql:ConnectionString)</dt>
        <dd>{yes(data.sql.connectionConfigured)}</dd>
        <dt>Items query</dt>
        <dd>{yes(data.sql.itemsQuery)}</dd>
        <dt>Product types query</dt>
        <dd>{yes(data.sql.productTypesQuery)}</dd>
        <dt>Suppliers query</dt>
        <dd>{yes(data.sql.suppliersQuery)}</dd>
        <dt>Customers query (group-wide, or per site)</dt>
        <dd>{data.sql.customerSites.length > 0 ? `${yes(data.sql.customersQuery)}: ${data.sql.customerSites.join(', ')}` : yes(data.sql.customersQuery)}</dd>
      </dl>
      <TestButton source="sql" />
    </Card>
  );
}

// ----- Power BI -----

export function PowerBiSection() {
  const md = useMasterData();
  if (md.isLoading) {
    return (
      <Card pad>
        <SkeletonRows rows={4} label="Loading the Power BI settings" />
      </Card>
    );
  }
  if (md.isError || !md.data) {
    return (
      <Card pad>
        <ErrorState onRetry={() => void md.refetch()} />
      </Card>
    );
  }
  return <PowerBiForm key={JSON.stringify(md.data.powerBi)} data={md.data} />;
}

function PowerBiForm({ data }: { data: MasterDataSync }) {
  const api = useApi();
  const pb = data.powerBi;
  const [form, setForm] = useState<PowerBiSettingsInput>({
    tenantId: pb.tenantId,
    clientId: pb.clientId,
    workspaceId: pb.workspaceId,
    datasetId: pb.datasetId,
    itemsQuery: pb.itemsQuery,
    productTypesQuery: pb.productTypesQuery,
    suppliersQuery: pb.suppliersQuery,
    customersQuery: pb.customersQuery,
  });
  const { mutation, errors } = useMasterDataMutation((v: PowerBiSettingsInput) => api.savePowerBi(v), 'Power BI settings saved.');
  const set = (patch: Partial<PowerBiSettingsInput>) => setForm((f) => ({ ...f, ...patch }));
  const used = ENTITIES.filter((e) => ({ Items: data.items, ProductTypes: data.productTypes, Suppliers: data.suppliers, Customers: data.customers })[e] === 'PowerBi');
  const id = (label: string, field: 'tenantId' | 'clientId' | 'workspaceId' | 'datasetId', hint: string) => (
    <Field label={label} error={errors[field]} hint={hint}>
      {(p) => <TextInput {...p} spellCheck={false} autoComplete="off" value={form[field]} onChange={(e) => set({ [field]: e.target.value })} />}
    </Field>
  );
  const query = (label: string, field: 'itemsQuery' | 'productTypesQuery' | 'suppliersQuery' | 'customersQuery', columns: string) => (
    <Field label={label} optional error={errors[field]} hint={`A table name or a DAX query. Columns: ${columns}.`}>
      {(p) => <Textarea {...p} rows={3} spellCheck={false} className="code-input" value={form[field]} onChange={(e) => set({ [field]: e.target.value })} />}
    </Field>
  );
  return (
    <>
      <Card pad>
        <CardTitle>Power BI connection</CardTitle>
        <p className="muted settings-intro">
          Reads items, product types or suppliers from a Power BI dataset with the executeQueries API, signed in as an Entra app (service principal) that has access to the workspace. Choose Power BI as the source for a list under{' '}
          <Link to="/settings/data-sync">Data sync</Link>
          {used.length > 0 ? ` (now used for: ${used.map((e) => ENTITY_LABEL[e].toLowerCase()).join(', ')})` : ''}.
        </p>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            mutation.mutate(form);
          }}
        >
          <div className="form-grid">
            {id('Tenant id', 'tenantId', "The directory (tenant) id, or the tenant's domain.")}
            {id('Client id', 'clientId', 'The application (client) id of the app registration.')}
            {id('Workspace id', 'workspaceId', 'From the workspace address: …/groups/{id}/…')}
            {id('Dataset id', 'datasetId', 'From the dataset address: …/datasets/{id}/…')}
          </div>
          <div className="secret-status" role="note">
            <strong>Client secret</strong>
            {pb.clientSecretConfigured ? (
              <span>
                <Pill small tone="green">
                  Set on the server
                </Pill>{' '}
                <span className="caption">It is never shown. To change it, update the server setting {pb.clientSecretSetting}.</span>
              </span>
            ) : (
              <span className="caption">
                Not set. The secret is not stored in the app: add it as the server setting <code>{pb.clientSecretSetting}</code>, best as a Key Vault reference (see the runbook).
              </span>
            )}
          </div>
          {query('Items', 'itemsQuery', 'ItemNo, ItemName, ProductTypeCode, Unit, IsActive')}
          {query('Product types', 'productTypesQuery', 'ProductTypeCode, Name (NameDa, NamePl, NameIt), IsActive')}
          {query('Suppliers', 'suppliersQuery', 'SupplierNumber, SupplierName, Email, Country, RegistrationNumber, IsActive')}
          {query('Customers', 'customersQuery', 'SiteCode, CustomerNo, CustomerName, Country, IsActive')}
          <div className="settings-actions">
            <Button type="submit" loading={mutation.isPending}>
              Save
            </Button>
          </div>
        </form>
      </Card>
      <Card pad>
        <CardTitle>Test the connection</CardTitle>
        <p className="muted settings-intro">Signs in with the saved settings and runs a one-row query on the dataset. Save first.</p>
        <TestButton source="power-bi" />
      </Card>
    </>
  );
}
