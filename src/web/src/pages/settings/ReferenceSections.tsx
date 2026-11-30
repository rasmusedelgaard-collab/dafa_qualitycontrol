// Admin screens for reference data: sites and rates, inspection types, product types, the defect
// catalogue, suppliers and exchange rates. Every save refreshes the session's lookups.
import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { qk, useApi, useLookups } from '../../app/context';
import { Button, Card, CardTitle, EmptyState, Field, Modal, NumberInput, Pill, Select, PagedTable, TextInput, useToast, type Column } from '../../components';
import { LANGUAGES, SEVERITIES, type DefectCategory, type DefectType, type FxRate, type Id, type InspectionType, type OrderKind, type ProductType, type Severity, type Site, type Supplier, type Text, type UsageKind } from '../../api/types';
import { fieldErrors } from '../../lib/errors';
import { useText } from '../../i18n';
import { SyncNotice } from './MasterDataSections';
import { LinkedDocuments } from './LinkedDocuments';
import { SpecificationsCard } from './SpecificationsCard';

// ----- Shared pieces -----

/** A save that refreshes lookups, closes the dialog and keeps the API's field errors for the form. */
function useSave<T>(save: (value: T) => Promise<unknown>, onDone: () => void, message: string) {
  const client = useQueryClient();
  const toast = useToast();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const mutation = useMutation({
    mutationFn: save,
    onSuccess: async () => {
      setErrors({});
      await client.invalidateQueries({ queryKey: qk.lookups });
      toast.show(message);
      onDone();
    },
    onError: (e) => {
      const fields = fieldErrors(e);
      setErrors(fields);
      if (Object.keys(fields).length === 0) toast.error(e);
    },
  });
  return { save: (value: T) => mutation.mutate(value), saving: mutation.isPending, errors };
}

const LANGUAGE_NAMES: Record<string, string> = { en: 'English', da: 'Danish', pl: 'Polish', it: 'Italian' };

/** Name in the four languages. English is required; the others fall back to English. */
function TextFields({ label, value, onChange, errors, field = 'name' }: { label: string; value: Text; onChange: (t: Text) => void; errors: Record<string, string>; field?: string }) {
  return (
    <div className="form-grid">
      {LANGUAGES.map(({ code: lang }) => (
        <Field key={lang} label={`${label} (${LANGUAGE_NAMES[lang]})`} optional={lang !== 'en'} error={errors[`${field}.${lang}`] ?? (lang === 'en' ? errors[field] : undefined)}>
          {(p) => <TextInput {...p} value={value[lang] ?? ''} onChange={(e) => onChange({ ...value, [lang]: e.target.value })} />}
        </Field>
      ))}
    </div>
  );
}

function Check({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

function SortField({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <Field label="Sort order" optional hint="Lower numbers come first.">
      {(p) => <TextInput {...p} type="number" inputMode="numeric" value={String(value)} onChange={(e) => onChange(Number(e.target.value) || 0)} />}
    </Field>
  );
}

function EditorFooter({ onClose, saving }: { onClose: () => void; saving: boolean }) {
  return (
    <>
      <Button variant="secondary" type="button" onClick={onClose}>
        Cancel
      </Button>
      <Button type="submit" loading={saving}>
        Save
      </Button>
    </>
  );
}

/** Whether product types or suppliers are synced (Settings › Data sync): then they cannot be added here. */
function useSynced(entity: 'productTypes' | 'suppliers'): boolean {
  const api = useApi();
  const md = useQuery({ queryKey: qk.admin('master-data'), queryFn: () => api.getMasterData() });
  return (md.data?.[entity] ?? 'None') !== 'None';
}

/**
 * Delete for reference data that was never used (Release 4, B4 and B6). The server says whether it
 * may be deleted and, if not, why; deleting asks once more.
 */
function DeleteRow({ kind, id, what, onDeleted }: { kind: UsageKind; id: Id; what: string; onDeleted: () => void }) {
  const api = useApi();
  const client = useQueryClient();
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const usage = useQuery({ queryKey: qk.admin('usage', kind, id), queryFn: () => api.getUsage(kind, id) });
  const remove = useMutation({
    mutationFn: () => api.deleteReference(kind, id),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: qk.lookups });
      toast.show(`${what} deleted.`);
      onDeleted();
    },
    onError: (e) => toast.error(e),
  });
  if (!usage.data) return null;
  if (!usage.data.canDelete) {
    return <p className="usage-note">Delete is not available. {usage.data.reason}</p>;
  }
  return confirming ? (
    <div className="delete-confirm" role="alert">
      <span>Delete {what.toLowerCase()} for good? This cannot be undone.</span>
      <span className="settings-actions">
        <Button variant="secondary" size="sm" type="button" onClick={() => setConfirming(false)}>
          Keep it
        </Button>
        <Button variant="danger" size="sm" type="button" loading={remove.isPending} onClick={() => remove.mutate()}>
          Delete
        </Button>
      </span>
    </div>
  ) : (
    <div>
      <Button variant="ghost" size="sm" icon="trash" type="button" onClick={() => setConfirming(true)}>
        Delete {what.toLowerCase()}
      </Button>
      <p className="usage-note">Never used, so it can be deleted.</p>
    </div>
  );
}

const active = (isActive: boolean) => <Pill tone={isActive ? 'green' : 'gray'}>{isActive ? 'Active' : 'Inactive'}</Pill>;
const sourceLabel = (source?: string) => (source === 'Sql' ? 'ERP SQL' : source === 'PowerBi' ? 'Power BI' : 'Manual');
const emptyText = (): Text => ({ en: '', da: '', pl: '', it: '' });

/** A card with a title, an optional add button and a table whose rows open the editor. */
function ListCard<T>({ title, addLabel, onAdd, columns, rows, rowKey, onOpen, empty, intro, notice }: { title: string; addLabel?: string; onAdd?: () => void; columns: Column<T>[]; rows: T[]; rowKey: (row: T) => string; onOpen: (row: T) => void; empty: string; intro?: ReactNode; notice?: ReactNode }) {
  return (
    <Card pad>
      <CardTitle
        action={
          onAdd ? (
            <Button variant="secondary" size="md" icon="plus" onClick={onAdd}>
              {addLabel}
            </Button>
          ) : undefined
        }
      >
        {title}
      </CardTitle>
      {intro ? <p className="muted settings-intro">{intro}</p> : null}
      {notice}
      {rows.length === 0 ? <EmptyState compact title={empty} /> : <PagedTable tableId={`ref-${title}`} caption={title} columns={columns} rows={rows} rowKey={rowKey} onRowClick={onOpen} />}
    </Card>
  );
}

// ----- Sites -----

export function SitesSection() {
  const { sites } = useLookups();
  const [editing, setEditing] = useState<Site | null>(null);
  const columns: Column<Site>[] = [
    { key: 'code', header: 'Code', render: (s) => s.code },
    { key: 'name', header: 'Site', render: (s) => s.name },
    { key: 'entity', header: 'Legal entity', render: (s) => s.legalEntity },
    { key: 'reg', header: 'Registration no.', render: (s) => s.registrationNumber ?? '–' },
    { key: 'rate', header: 'Hourly rate', render: (s) => `${s.hourlyRate.toLocaleString()} ${s.currency}` },
    { key: 'active', header: 'Status', render: (s) => active(s.isActive) },
  ];
  return (
    <>
      <ListCard
        title="Sites and rates"
        intro="The legal entity and its company registration number are printed in the footer of the PDF reports. The hourly rate prices the hours spent on a defect (cost of poor quality), in the site's own currency."
        columns={columns}
        rows={sites}
        rowKey={(s) => s.id}
        onOpen={setEditing}
        empty="No sites"
      />
      {editing ? <SiteEditor site={editing} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

function SiteEditor({ site, onClose }: { site: Site; onClose: () => void }) {
  const api = useApi();
  const [name, setName] = useState(site.name);
  const [legalEntity, setLegalEntity] = useState(site.legalEntity);
  const [registrationNumber, setRegistration] = useState(site.registrationNumber ?? '');
  const [currency, setCurrency] = useState(site.currency);
  const [rate, setRate] = useState(String(site.hourlyRate));
  const [isActive, setActive] = useState(site.isActive);
  const { save, saving, errors } = useSave(() => api.updateSite(site.id, { name, legalEntity, registrationNumber: registrationNumber.trim() || null, currency: currency.trim().toUpperCase(), hourlyRate: Number(rate) || 0, isActive }), onClose, 'Site saved.');
  return (
    <Modal title={`Site ${site.code}`} onClose={onClose} onSubmit={() => save(undefined)} footer={<EditorFooter onClose={onClose} saving={saving} />}>
      <Field label="Name" error={errors.name}>
        {(p) => <TextInput {...p} value={name} onChange={(e) => setName(e.target.value)} />}
      </Field>
      <div className="form-grid">
        <Field label="Legal entity" error={errors.legalEntity}>
          {(p) => <TextInput {...p} value={legalEntity} onChange={(e) => setLegalEntity(e.target.value)} />}
        </Field>
        <Field label="Company registration number" optional error={errors.registrationNumber} hint="E.g. the CVR, KRS or VAT number; shown in the report footer.">
          {(p) => <TextInput {...p} value={registrationNumber} onChange={(e) => setRegistration(e.target.value)} />}
        </Field>
      </div>
      <div className="form-grid">
        <Field label="Currency" error={errors.currency} hint="Three letters, e.g. DKK.">
          {(p) => <TextInput {...p} maxLength={3} value={currency} onChange={(e) => setCurrency(e.target.value)} />}
        </Field>
        <Field label="Hourly rate" error={errors.hourlyRate}>
          {(p) => <NumberInput {...p} value={rate} onValueChange={setRate} />}
        </Field>
      </div>
      <Check label="Active" checked={isActive} onChange={setActive} />
    </Modal>
  );
}

// ----- Inspection types -----

const ORDER_KINDS: { value: OrderKind; label: string }[] = [
  { value: 'Production', label: 'Production order' },
  { value: 'Purchase', label: 'Purchase order' },
  { value: 'None', label: 'No order' },
];

export function InspectionTypesSection() {
  const { inspectionTypes } = useLookups();
  const text = useText();
  const [editing, setEditing] = useState<InspectionType | 'new' | null>(null);
  const columns: Column<InspectionType>[] = [
    { key: 'code', header: 'Code', render: (x) => x.code },
    { key: 'name', header: 'Name', render: (x) => text(x.name) },
    { key: 'order', header: 'Linked to', render: (x) => ORDER_KINDS.find((k) => k.value === x.orderKind)?.label ?? x.orderKind },
    { key: 'approval', header: 'QC manager sign-off', render: (x) => (x.requiresApproval ? 'Required' : 'Not required') },
    { key: 'active', header: 'Status', render: (x) => active(x.isActive) },
  ];
  return (
    <>
      <ListCard
        title="Inspection types"
        addLabel="Add inspection type"
        onAdd={() => setEditing('new')}
        columns={columns}
        rows={inspectionTypes}
        rowKey={(x) => x.id}
        onOpen={setEditing}
        empty="No inspection types"
      />
      {editing ? <InspectionTypeEditor item={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

function InspectionTypeEditor({ item, onClose }: { item: InspectionType | null; onClose: () => void }) {
  const api = useApi();
  const [code, setCode] = useState(item?.code ?? '');
  const [name, setName] = useState<Text>(item?.name ?? emptyText());
  const [orderKind, setOrderKind] = useState<OrderKind>(item?.orderKind ?? 'Production');
  const [requiresApproval, setApproval] = useState(item?.requiresApproval ?? true);
  const [isActive, setActive] = useState(item?.isActive ?? true);
  const [sortOrder, setSort] = useState(item?.sortOrder ?? 0);
  const { save, saving, errors } = useSave(() => api.saveInspectionType(item?.id ?? null, { code, name, orderKind, requiresApproval, isActive, sortOrder }), onClose, 'Inspection type saved.');
  return (
    <Modal title={item ? 'Edit inspection type' : 'New inspection type'} subtitle={item?.isSystem ? 'Built-in type: the code cannot change.' : undefined} wide onClose={onClose} onSubmit={() => save(undefined)} footer={<EditorFooter onClose={onClose} saving={saving} />}>
      <Field label="Code" error={errors.code}>
        {(p) => <TextInput {...p} value={code} disabled={item?.isSystem} onChange={(e) => setCode(e.target.value)} />}
      </Field>
      <TextFields label="Name" value={name} onChange={setName} errors={errors} />
      <Field label="Linked to" error={errors.orderKind}>
        {(p) => <Select {...p} options={ORDER_KINDS} value={orderKind} onChange={(e) => setOrderKind(e.target.value as OrderKind)} />}
      </Field>
      <Check label="QC manager sign-off required" checked={requiresApproval} onChange={setApproval} />
      <Check label="Active" checked={isActive} onChange={setActive} />
      <SortField value={sortOrder} onChange={setSort} />
      {item ? <LinkedDocuments target="InspectionType" targetId={item.id} name={item.name.en} /> : null}
    </Modal>
  );
}

// ----- Product types -----

export function ProductTypesSection() {
  const { productTypes } = useLookups();
  const text = useText();
  const [editing, setEditing] = useState<ProductType | 'new' | null>(null);
  const synced = useSynced('productTypes');
  const columns: Column<ProductType>[] = [
    { key: 'code', header: 'Code', render: (x) => x.code },
    { key: 'name', header: 'Name', render: (x) => text(x.name) },
    { key: 'source', header: 'Source', render: (x) => sourceLabel(x.source) },
    { key: 'active', header: 'Status', render: (x) => active(x.isActive) },
  ];
  return (
    <>
      <ListCard
        title="Product types"
        intro={
          <>
            Checklists are chosen by inspection type and product type. The code matches the product group in the order data. A product type that no item, checklist or inspection uses can be deleted; otherwise set it inactive.
          </>
        }
        notice={<SyncNotice entity="ProductTypes" />}
        addLabel="Add product type"
        onAdd={synced ? undefined : () => setEditing('new')}
        columns={columns}
        rows={productTypes}
        rowKey={(x) => x.id}
        onOpen={setEditing}
        empty="No product types"
      />
      <SpecificationsCard />
      {editing ? <ProductTypeEditor item={editing === 'new' ? null : editing} synced={synced} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

function ProductTypeEditor({ item, synced, onClose }: { item: ProductType | null; synced: boolean; onClose: () => void }) {
  const api = useApi();
  const [code, setCode] = useState(item?.code ?? '');
  const [name, setName] = useState<Text>(item?.name ?? emptyText());
  const [isActive, setActive] = useState(item?.isActive ?? true);
  const [sortOrder, setSort] = useState(item?.sortOrder ?? 0);
  const { save, saving, errors } = useSave(() => api.saveProductType(item?.id ?? null, { code, name, isActive, sortOrder }), onClose, 'Product type saved.');
  return (
    <Modal
      title={item ? 'Edit product type' : 'New product type'}
      subtitle={synced && item?.source && item.source !== 'Manual' ? 'Synced: the code and name come from the source. You can set it inactive and change the sort order.' : undefined}
      wide
      onClose={onClose}
      onSubmit={() => save(undefined)}
      footer={<EditorFooter onClose={onClose} saving={saving} />}
    >
      <Field label="Code" error={errors.code}>
        {(p) => <TextInput {...p} value={code} onChange={(e) => setCode(e.target.value)} />}
      </Field>
      <TextFields label="Name" value={name} onChange={setName} errors={errors} />
      <Check label="Active" checked={isActive} onChange={setActive} />
      <SortField value={sortOrder} onChange={setSort} />
      {item ? <LinkedDocuments target="ProductType" targetId={item.id} name={item.name.en} /> : null}
      {item ? <DeleteRow kind="product-types" id={item.id} what="Product type" onDeleted={onClose} /> : null}
    </Modal>
  );
}

// ----- Defect catalogue -----

const SEVERITY_TONE: Record<Severity, 'red' | 'amber' | 'gray'> = { Critical: 'red', Major: 'amber', Minor: 'gray' };

export function DefectsSection() {
  const { defectCategories } = useLookups();
  const text = useText();
  const [category, setCategory] = useState<DefectCategory | 'new' | null>(null);
  const [type, setType] = useState<{ item: DefectType | null; categoryId: Id } | null>(null);
  const columns: Column<DefectType>[] = [
    { key: 'code', header: 'Code', render: (x) => x.code },
    { key: 'name', header: 'Defect', render: (x) => text(x.name) },
    { key: 'severity', header: 'Default severity', render: (x) => <Pill tone={SEVERITY_TONE[x.defaultSeverity]}>{x.defaultSeverity}</Pill> },
    { key: 'active', header: 'Status', render: (x) => active(x.isActive) },
  ];
  return (
    <>
      <Card pad>
        <CardTitle
          action={
            <Button variant="secondary" size="md" icon="plus" onClick={() => setCategory('new')}>
              Add category
            </Button>
          }
        >
          Defect catalogue
        </CardTitle>
        <p className="muted settings-intro">Inspectors pick defects from this list. The severity can be changed on each defect. A category or defect that no logged defect uses can be deleted (open it); otherwise set it inactive.</p>
        {defectCategories.length === 0 ? <EmptyState compact title="No categories" /> : null}
      </Card>
      {defectCategories.map((c) => (
        <Card pad key={c.id}>
          <CardTitle
            action={
              <span className="settings-actions">
                <Button variant="ghost" size="md" icon="pen" onClick={() => setCategory(c)}>
                  Edit
                </Button>
                <Button variant="secondary" size="md" icon="plus" onClick={() => setType({ item: null, categoryId: c.id })}>
                  Add defect
                </Button>
              </span>
            }
          >
            {text(c.name)}
            {c.isActive ? null : ' (inactive)'}
          </CardTitle>
          {c.types.length === 0 ? (
            <EmptyState compact title="No defects in this category" />
          ) : (
            <PagedTable tableId="ref-defect-types" caption={text(c.name)} columns={columns} rows={c.types} rowKey={(x) => x.id} onRowClick={(x) => setType({ item: x, categoryId: c.id })} />
          )}
        </Card>
      ))}
      {category ? <DefectCategoryEditor item={category === 'new' ? null : category} onClose={() => setCategory(null)} /> : null}
      {type ? <DefectTypeEditor item={type.item} categoryId={type.categoryId} onClose={() => setType(null)} /> : null}
    </>
  );
}

function DefectCategoryEditor({ item, onClose }: { item: DefectCategory | null; onClose: () => void }) {
  const api = useApi();
  const [name, setName] = useState<Text>(item?.name ?? emptyText());
  const [isActive, setActive] = useState(item?.isActive ?? true);
  const [sortOrder, setSort] = useState(item?.sortOrder ?? 0);
  const { save, saving, errors } = useSave(() => api.saveDefectCategory(item?.id ?? null, { name, isActive, sortOrder }), onClose, 'Category saved.');
  return (
    <Modal title={item ? 'Edit category' : 'New category'} wide onClose={onClose} onSubmit={() => save(undefined)} footer={<EditorFooter onClose={onClose} saving={saving} />}>
      <TextFields label="Name" value={name} onChange={setName} errors={errors} />
      <Check label="Active" checked={isActive} onChange={setActive} />
      <SortField value={sortOrder} onChange={setSort} />
      {item ? <DeleteRow kind="defect-categories" id={item.id} what="Category" onDeleted={onClose} /> : null}
    </Modal>
  );
}

function DefectTypeEditor({ item, categoryId, onClose }: { item: DefectType | null; categoryId: Id; onClose: () => void }) {
  const api = useApi();
  const { defectCategories } = useLookups();
  const text = useText();
  const [category, setCategory] = useState(categoryId);
  const [code, setCode] = useState(item?.code ?? '');
  const [name, setName] = useState<Text>(item?.name ?? emptyText());
  const [defaultSeverity, setSeverity] = useState<Severity>(item?.defaultSeverity ?? 'Major');
  const [isActive, setActive] = useState(item?.isActive ?? true);
  const [sortOrder, setSort] = useState(item?.sortOrder ?? 0);
  const { save, saving, errors } = useSave(() => api.saveDefectType(item?.id ?? null, { categoryId: category, code, name, defaultSeverity, isActive, sortOrder }), onClose, 'Defect saved.');
  return (
    <Modal title={item ? 'Edit defect' : 'New defect'} wide onClose={onClose} onSubmit={() => save(undefined)} footer={<EditorFooter onClose={onClose} saving={saving} />}>
      <div className="form-grid">
        <Field label="Category" error={errors.categoryId}>
          {(p) => <Select {...p} options={defectCategories.map((c) => ({ value: c.id, label: text(c.name) }))} value={category} onChange={(e) => setCategory(e.target.value)} />}
        </Field>
        <Field label="Code" error={errors.code}>
          {(p) => <TextInput {...p} value={code} onChange={(e) => setCode(e.target.value)} />}
        </Field>
      </div>
      <TextFields label="Name" value={name} onChange={setName} errors={errors} />
      <Field label="Default severity" error={errors.defaultSeverity}>
        {(p) => <Select {...p} options={SEVERITIES.map((s) => ({ value: s, label: s }))} value={defaultSeverity} onChange={(e) => setSeverity(e.target.value as Severity)} />}
      </Field>
      <Check label="Active" checked={isActive} onChange={setActive} />
      <SortField value={sortOrder} onChange={setSort} />
      {item ? <DeleteRow kind="defect-types" id={item.id} what="Defect" onDeleted={onClose} /> : null}
    </Modal>
  );
}

// ----- Suppliers -----

export function SuppliersSection() {
  const { suppliers } = useLookups();
  const [editing, setEditing] = useState<Supplier | 'new' | null>(null);
  const synced = useSynced('suppliers');
  const columns: Column<Supplier>[] = [
    { key: 'number', header: 'Number', render: (x) => x.number },
    { key: 'name', header: 'Supplier', render: (x) => x.name },
    { key: 'country', header: 'Country', render: (x) => x.country ?? '' },
    { key: 'reg', header: 'Registration no.', render: (x) => x.registrationNumber ?? '' },
    { key: 'source', header: 'Source', render: (x) => sourceLabel(x.source) },
    { key: 'owner', header: 'Responsible', render: (x) => x.responsibleName ?? '' },
    { key: 'active', header: 'Status', render: (x) => active(x.isActive) },
  ];
  return (
    <>
      <ListCard
        title="Suppliers"
        intro="The responsible person follows up on supplier defects and escalates to the supplier. Suppliers can be synced from the ERP or Power BI by supplier number (Data sync)."
        notice={<SyncNotice entity="Suppliers" />}
        addLabel="Add supplier"
        onAdd={synced ? undefined : () => setEditing('new')}
        columns={columns}
        rows={suppliers}
        rowKey={(x) => x.id}
        onOpen={setEditing}
        empty="No suppliers"
      />
      {editing ? <SupplierEditor item={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

function SupplierEditor({ item, onClose }: { item: Supplier | null; onClose: () => void }) {
  const api = useApi();
  const { users } = useLookups();
  const [number, setNumber] = useState(item?.number ?? '');
  const [name, setName] = useState(item?.name ?? '');
  const [email, setEmail] = useState(item?.email ?? '');
  const [country, setCountry] = useState(item?.country ?? '');
  const [registrationNumber, setRegistration] = useState(item?.registrationNumber ?? '');
  const [responsibleUserId, setResponsible] = useState(item?.responsibleUserId ?? '');
  const [isActive, setActive] = useState(item?.isActive ?? true);
  const { save, saving, errors } = useSave(
    () => api.saveSupplier(item?.id ?? null, { number, name, email: email.trim() || null, country: country.trim() || null, registrationNumber: registrationNumber.trim() || null, responsibleUserId: responsibleUserId || null, isActive }),
    onClose,
    'Supplier saved.',
  );
  const people = users.filter((u) => u.roles.some((r) => r === 'QcManager' || r === 'Inspector' || r === 'Admin'));
  return (
    <Modal title={item ? 'Edit supplier' : 'New supplier'} onClose={onClose} onSubmit={() => save(undefined)} footer={<EditorFooter onClose={onClose} saving={saving} />}>
      <div className="form-grid">
        <Field label="Supplier number" error={errors.number}>
          {(p) => <TextInput {...p} value={number} onChange={(e) => setNumber(e.target.value)} />}
        </Field>
        <Field label="Country" optional error={errors.country}>
          {(p) => <TextInput {...p} value={country} onChange={(e) => setCountry(e.target.value)} />}
        </Field>
      </div>
      <Field label="Name" error={errors.name}>
        {(p) => <TextInput {...p} value={name} onChange={(e) => setName(e.target.value)} />}
      </Field>
      <Field label="Company registration number" optional error={errors.registrationNumber} hint="E.g. the VAT or company number.">
        {(p) => <TextInput {...p} value={registrationNumber} onChange={(e) => setRegistration(e.target.value)} />}
      </Field>
      <Field label="E-mail for quality matters" optional error={errors.email}>
        {(p) => <TextInput {...p} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />}
      </Field>
      <Field label="Responsible (internal)" optional error={errors.responsibleUserId}>
        {(p) => <Select {...p} placeholder="Nobody yet" options={people.map((u) => ({ value: u.id, label: u.name }))} value={responsibleUserId} onChange={(e) => setResponsible(e.target.value)} />}
      </Field>
      <Check label="Active" checked={isActive} onChange={setActive} />
    </Modal>
  );
}

// ----- Exchange rates -----

export function FxSection() {
  const api = useApi();
  const { fxRates, sites } = useLookups();
  const currencies = [...new Set([...fxRates.map((r) => r.currency), ...sites.map((s) => s.currency), 'DKK'])].sort();
  const initial = Object.fromEntries(currencies.map((c) => [c, String(fxRates.find((r) => r.currency === c)?.rateToDkk ?? (c === 'DKK' ? 1 : ''))]));
  const [rates, setRates] = useState<Record<string, string>>(initial);
  const { save, saving, errors } = useSave(
    (value: FxRate[]) => api.saveFxRates(value),
    () => undefined,
    'Exchange rates saved.',
  );
  const submit = () => save(currencies.map((c) => ({ currency: c, rateToDkk: Number(rates[c]) || 0 })));
  return (
    <Card pad>
      <CardTitle>Exchange rates</CardTitle>
      <p className="muted settings-intro">Costs are kept in the site's currency and converted to DKK with these rates for group reporting. One unit of the currency equals this many DKK.</p>
      <form
        className="fx-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {currencies.map((c, i) => (
          <Field key={c} label={`1 ${c} in DKK`} error={errors[`rates.${i}.rateToDkk`] ?? errors[`rates.${i}`]}>
            {(p) => <NumberInput {...p} decimals={4} value={rates[c] ?? ''} disabled={c === 'DKK'} onValueChange={(v) => setRates({ ...rates, [c]: v })} />}
          </Field>
        ))}
        <div>
          <Button type="submit" loading={saving}>
            Save rates
          </Button>
        </div>
      </form>
    </Card>
  );
}
