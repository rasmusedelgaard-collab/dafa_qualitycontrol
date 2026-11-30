import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { SEVERITIES, type Complaint, type ComplaintInput, type ComplaintLinkKind, type Id, type Severity } from '../../api/types';
import { qk, useApi, useLookups, useSites } from '../../app/context';
import { Button, Field, Modal, NumberValueInput, SearchSelect, Segmented, Select, Textarea, TextInput, useToast } from '../../components';
import { useT, useText, type MessageKey } from '../../i18n';
import { fieldErrors, isConflict } from '../../lib/errors';
import { useOwnerOptions } from '../capa/labels';
import { utcToday } from './labels';

/** 400 field errors at the fields, 409 to the caller (it reloads), anything else as a toast. */
function useFormErrors(onConflict?: (e: unknown) => void) {
  const toast = useToast();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const onError = (e: unknown) => {
    if (isConflict(e) && onConflict) return onConflict(e);
    const fields = fieldErrors(e);
    setErrors(fields);
    if (Object.keys(fields).length === 0) toast.error(e);
  };
  return { errors, onError };
}

/** The inspection a complaint is logged from (fills site, order, item, customer and supplier). */
export interface ComplaintSource {
  inspectionId: Id;
  siteId: Id;
  label: string;
  customerName?: string | null;
  orderNo?: string;
  itemNo?: string;
  itemName?: string;
}

interface FormState {
  siteId: Id;
  /** Round 3, batch B: the customer of the site's customer list ('' while none is chosen). */
  customerId: Id | '';
  /** Free text: a site without a customer list, or the text of a complaint not linked yet. */
  customerName: string;
  customerReference: string;
  receivedOn: string;
  orderNo: string;
  itemNo: string;
  itemName: string;
  lotNo: string;
  quantity: number | null;
  unit: string;
  defectTypeId: string;
  supplierId: string;
  description: string;
  severity: Severity;
  ownerId: string;
  responseDue: string;
}

/** The name as CustomerLinks.NameKey compares it: case, full stops, commas and extra spaces ignored. */
const nameKey = (name: string) => name.trim().toLowerCase().replace(/[.,]/g, '').replace(/\s+/g, ' ');

/**
 * The customer of a complaint: picked from the site's customer list; free text only for a site
 * that has no list. A complaint logged before the list keeps its text until a customer is chosen.
 */
function CustomerField({ f, set, errors, isNew }: { f: FormState; set: (p: Partial<FormState>) => void; errors: Record<string, string>; isNew: boolean }) {
  const api = useApi();
  const t = useT();
  const customers = useQuery({ queryKey: qk.customers('lookup', f.siteId), queryFn: () => api.lookupCustomers(f.siteId), enabled: !!f.siteId, staleTime: 5 * 60_000 });
  const list = customers.data ?? [];
  // A name from an inspection's order: the same customer of the list when the name matches.
  const match = !f.customerId && f.customerName ? list.find((c) => nameKey(c.name) === nameKey(f.customerName)) : undefined;
  useEffect(() => {
    if (match) set({ customerId: match.id, customerName: match.name });
  }, [match, set]);
  const error = errors.customerId ?? errors.customerName;
  if (customers.isSuccess && list.length === 0) {
    return (
      <Field label={t('complaint.customer')} error={error}>
        {(p) => <TextInput {...p} value={f.customerName} onChange={(e) => set({ customerName: e.target.value })} maxLength={200} />}
      </Field>
    );
  }
  const legacy = !isNew && !f.customerId && f.customerName ? f.customerName : null;
  return (
    <Field label={t('complaint.customer')} error={error} hint={legacy ? t('complaint.customerLegacy', { name: legacy }) : undefined}>
      {(p) => (
        <SearchSelect
          {...p}
          variant="field"
          label={t('complaint.customer')}
          searchFrom={0}
          disabled={customers.isLoading}
          placeholder={legacy ?? t('complaint.chooseCustomer')}
          options={list.map((c) => ({ value: c.id, label: c.name, hint: [c.number, c.country].filter(Boolean).join(' · ') }))}
          value={f.customerId || undefined}
          onChange={(v) => set({ customerId: v, customerName: list.find((c) => c.id === v)?.name ?? f.customerName })}
        />
      )}
    </Field>
  );
}

function ComplaintFields({ f, set, errors, isNew, fromInspection }: { f: FormState; set: (p: Partial<FormState>) => void; errors: Record<string, string>; isNew: boolean; fromInspection: boolean }) {
  const t = useT();
  const text = useText();
  const sites = useSites();
  const { suppliers, defectCategories } = useLookups();
  const owners = useOwnerOptions(f.siteId, f.ownerId);
  return (
    <>
      {isNew && !fromInspection && sites.length > 1 ? (
        <Field label={t('common.site')} error={errors.siteId}>
          {(p) => <Select {...p} options={sites.map((s) => ({ value: s.id, label: `${s.code} – ${s.name}` }))} value={f.siteId} onChange={(e) => set({ siteId: e.target.value, customerId: '', customerName: '' })} />}
        </Field>
      ) : null}
      {/* The customer picker takes the whole row (names are long, and it must not be cut off on a phone). */}
      <CustomerField f={f} set={set} errors={errors} isNew={isNew} />
      <div className="form-row form-row--align">
        <Field label={t('complaint.reference')} error={errors.customerReference} optional>
          {(p) => <TextInput {...p} value={f.customerReference} onChange={(e) => set({ customerReference: e.target.value })} maxLength={100} />}
        </Field>
        <Field label={t('complaint.received')} error={errors.receivedOn}>
          {(p) => <input {...p} type="date" className="input" max={utcToday()} value={f.receivedOn} onChange={(e) => set({ receivedOn: e.target.value })} />}
        </Field>
      </div>
      <div className="form-row form-row--align">
        <Field label={t('inspect.orderNo')} error={errors.orderNo} optional>
          {(p) => <TextInput {...p} value={f.orderNo} onChange={(e) => set({ orderNo: e.target.value })} maxLength={64} />}
        </Field>
        <Field label={t('complaint.lot')} error={errors.lotNo} optional>
          {(p) => <TextInput {...p} value={f.lotNo} onChange={(e) => set({ lotNo: e.target.value })} maxLength={64} />}
        </Field>
      </div>
      <div className="form-row form-row--align">
        <Field label={t('inspect.itemNo')} error={errors.itemNo}>
          {(p) => <TextInput {...p} value={f.itemNo} onChange={(e) => set({ itemNo: e.target.value })} maxLength={64} />}
        </Field>
        <Field label={t('inspect.itemName')} optional>
          {(p) => <TextInput {...p} value={f.itemName} onChange={(e) => set({ itemName: e.target.value })} maxLength={300} />}
        </Field>
      </div>
      <div className="form-row form-row--align">
        <Field label={t('complaint.quantity')} error={errors.quantity} optional>
          {(p) => <NumberValueInput {...p} value={f.quantity} onNumberChange={(v) => set({ quantity: v })} />}
        </Field>
        <Field label={t('ncr.unit')} optional>
          {(p) => <TextInput {...p} value={f.unit} onChange={(e) => set({ unit: e.target.value })} maxLength={16} />}
        </Field>
      </div>
      <Field label={t('defect.type')} error={errors.defectTypeId} optional>
        {(p) => (
          <Select
            {...p}
            placeholder={t('common.none')}
            options={defectCategories.flatMap((c) => c.types.filter((x) => x.isActive || x.id === f.defectTypeId).map((x) => ({ value: x.id, label: `${text(c.name)} › ${text(x.name)}` })))}
            value={f.defectTypeId}
            onChange={(e) => set({ defectTypeId: e.target.value })}
          />
        )}
      </Field>
      <Field label={t('defect.severity')} error={errors.severity}>
        {() => <Segmented mode="radio" block ariaLabel={t('defect.severity')} options={SEVERITIES.map((s) => ({ value: s, label: t(`severity.${s}` as MessageKey) }))} value={f.severity} onChange={(v) => set({ severity: v })} />}
      </Field>
      <Field label={t('complaint.description')} error={errors.description}>
        {(p) => <Textarea {...p} rows={4} maxLength={4000} value={f.description} onChange={(e) => set({ description: e.target.value })} />}
      </Field>
      <Field label={t('defect.supplier')} error={errors.supplierId} optional hint={t('complaint.supplierHint')}>
        {(p) => (
          <SearchSelect
            {...p}
            variant="field"
            label={t('defect.supplier')}
            allLabel={t('common.none')}
            searchFrom={0}
            options={suppliers.filter((s) => s.isActive || s.id === f.supplierId).map((s) => ({ value: s.id, label: s.name, hint: s.number }))}
            value={f.supplierId || undefined}
            onChange={(v) => set({ supplierId: v })}
          />
        )}
      </Field>
      <div className="form-row form-row--align">
        <Field label={t('capa.owner')} error={errors.ownerId} optional={isNew}>
          {(p) => <Select {...p} placeholder={isNew ? t('complaint.ownerMe') : undefined} options={owners} value={f.ownerId} onChange={(e) => set({ ownerId: e.target.value })} />}
        </Field>
        <Field label={t('complaint.responseDue')} error={errors.responseDue} optional={isNew} hint={isNew ? t('complaint.responseDueHint') : undefined}>
          {(p) => <input {...p} type="date" className="input" value={f.responseDue} onChange={(e) => set({ responseDue: e.target.value })} />}
        </Field>
      </div>
    </>
  );
}

const toInput = (f: FormState): ComplaintInput => ({
  customerId: f.customerId || null,
  customerName: f.customerId ? null : f.customerName.trim(),
  customerReference: f.customerReference.trim() || null,
  receivedOn: f.receivedOn || null,
  orderNo: f.orderNo.trim() || null,
  itemNo: f.itemNo.trim() || null,
  itemName: f.itemName.trim() || null,
  lotNo: f.lotNo.trim() || null,
  quantity: f.quantity,
  unit: f.unit.trim() || null,
  defectTypeId: f.defectTypeId || null,
  supplierId: f.supplierId || null,
  description: f.description.trim(),
  severity: f.severity,
  ownerId: f.ownerId || null,
  responseDue: f.responseDue || null,
});

/** Log a customer complaint: by hand, or from an inspection of the lot. */
export function NewComplaintDialog({ source, onClose }: { source?: ComplaintSource; onClose: () => void }) {
  const api = useApi();
  const t = useT();
  const navigate = useNavigate();
  const client = useQueryClient();
  const sites = useSites();
  const { errors, onError } = useFormErrors();
  const [f, setF] = useState<FormState>({
    siteId: source?.siteId ?? sites[0]?.id ?? '',
    customerId: '',
    customerName: source?.customerName ?? '',
    customerReference: '',
    receivedOn: utcToday(),
    orderNo: source?.orderNo ?? '',
    itemNo: source?.itemNo ?? '',
    itemName: source?.itemName ?? '',
    lotNo: '',
    quantity: null,
    unit: 'pcs',
    defectTypeId: '',
    supplierId: '',
    description: '',
    severity: 'Major',
    ownerId: '',
    responseDue: '',
  });
  const create = useMutation({
    mutationFn: () => api.createComplaint({ ...toInput(f), siteId: source ? null : f.siteId, inspectionId: source?.inspectionId ?? null, supplierId: f.supplierId || null }),
    onSuccess: (c) => {
      void client.invalidateQueries({ queryKey: qk.complaints() });
      void client.invalidateQueries({ queryKey: qk.inspections() });
      onClose();
      navigate(`/complaints/${c.id}`);
    },
    onError,
  });
  return (
    <Modal
      title={t('complaint.new')}
      subtitle={source?.label}
      onClose={onClose}
      onSubmit={() => create.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" icon="flag" loading={create.isPending}>
            {t('complaint.log')}
          </Button>
        </>
      }
    >
      <ComplaintFields f={f} set={(p) => setF((x) => ({ ...x, ...p }))} errors={errors} isNew fromInspection={!!source} />
    </Modal>
  );
}

interface DialogProps {
  complaint: Complaint;
  onDone: (c: Complaint) => void;
  onConflict: (e: unknown) => void;
  onClose: () => void;
}

/** Change what the complaint says, who owns it and when the answer is due. */
export function EditComplaintDialog({ complaint: c, onDone, onConflict, onClose }: DialogProps) {
  const api = useApi();
  const t = useT();
  const { errors, onError } = useFormErrors(onConflict);
  const [f, setF] = useState<FormState>({
    siteId: c.siteId,
    customerId: c.customerId ?? '',
    customerName: c.customerName,
    customerReference: c.customerReference ?? '',
    receivedOn: c.receivedOn,
    orderNo: c.orderNo,
    itemNo: c.itemNo,
    itemName: c.itemName,
    lotNo: c.lotNo,
    quantity: c.quantity,
    unit: c.unit,
    defectTypeId: c.defectTypeId ?? '',
    supplierId: c.supplierId ?? '',
    description: c.description,
    severity: c.severity,
    ownerId: c.ownerId,
    responseDue: c.responseDue,
  });
  const save = useMutation({ mutationFn: () => api.updateComplaint(c.id, { ...toInput(f), version: c.version }), onSuccess: onDone, onError });
  return (
    <Modal
      title={t('capa.edit')}
      subtitle={c.number}
      onClose={onClose}
      onSubmit={() => save.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" icon="check" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <ComplaintFields f={f} set={(p) => setF((x) => ({ ...x, ...p }))} errors={errors} isNew={false} fromInspection={false} />
    </Modal>
  );
}

/** Record the answer given to the customer and whether the complaint was justified. */
export function RespondDialog({ complaint: c, onDone, onConflict, onClose }: DialogProps) {
  const api = useApi();
  const t = useT();
  const { errors, onError } = useFormErrors(onConflict);
  const [justified, setJustified] = useState<'yes' | 'no' | 'unknown'>(c.justified === true ? 'yes' : c.justified === false ? 'no' : 'unknown');
  const [response, setResponse] = useState(c.response ?? '');
  const save = useMutation({
    mutationFn: () => api.respondComplaint(c.id, { version: c.version, justified: justified === 'yes' ? true : justified === 'no' ? false : null, response: response.trim() }),
    onSuccess: onDone,
    onError,
  });
  return (
    <Modal
      title={t('complaint.respond')}
      subtitle={`${c.number} · ${c.customerName}`}
      onClose={onClose}
      onSubmit={() => save.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" icon="send" loading={save.isPending}>
            {t('complaint.respond')}
          </Button>
        </>
      }
    >
      <Field label={t('complaint.justified')} error={errors.justified}>
        {() => (
          <Segmented
            mode="radio"
            block
            ariaLabel={t('complaint.justified')}
            options={[
              { value: 'yes', label: t('complaint.justifiedYes') },
              { value: 'no', label: t('complaint.justifiedNo') },
              { value: 'unknown', label: t('complaint.justifiedOpen') },
            ]}
            value={justified}
            onChange={setJustified}
          />
        )}
      </Field>
      <Field label={t('complaint.response')} error={errors.response} hint={t('complaint.responseHint')}>
        {(p) => <Textarea {...p} rows={5} maxLength={4000} value={response} onChange={(e) => setResponse(e.target.value)} />}
      </Field>
    </Modal>
  );
}

/** Close a responded complaint, or open it again (a comment is required to reopen). */
export function CloseComplaintDialog({ complaint: c, mode, onDone, onConflict, onClose }: DialogProps & { mode: 'close' | 'reopen' }) {
  const api = useApi();
  const t = useT();
  const { errors, onError } = useFormErrors(onConflict);
  const [comment, setComment] = useState('');
  const save = useMutation({
    mutationFn: () => (mode === 'close' ? api.closeComplaint(c.id, { version: c.version, comment: comment.trim() || null }) : api.reopenComplaint(c.id, { version: c.version, comment: comment.trim() })),
    onSuccess: onDone,
    onError,
  });
  const title = mode === 'close' ? t('complaint.close') : t('complaint.reopen');
  return (
    <Modal
      title={title}
      subtitle={c.number}
      onClose={onClose}
      onSubmit={() => save.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" icon="check" loading={save.isPending}>
            {title}
          </Button>
        </>
      }
    >
      <Field label={t('inspect.comment')} error={errors.comment} optional={mode === 'close'}>
        {(p) => <Textarea {...p} rows={3} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} />}
      </Field>
    </Modal>
  );
}

/** Link an inspection, NCR or CAPA by its number. */
export function LinkDialog({ complaint: c, onDone, onConflict, onClose }: DialogProps) {
  const api = useApi();
  const t = useT();
  const { errors, onError } = useFormErrors(onConflict);
  const [kind, setKind] = useState<ComplaintLinkKind>('Inspection');
  const [number, setNumber] = useState('');
  const save = useMutation({ mutationFn: () => api.linkComplaint(c.id, { kind, number: number.trim() }), onSuccess: onDone, onError });
  const kinds: ComplaintLinkKind[] = ['Inspection', ...(c.ncr ? [] : (['Ncr'] as const)), ...(c.capa ? [] : (['Capa'] as const))];
  return (
    <Modal
      title={t('complaint.link')}
      subtitle={c.number}
      onClose={onClose}
      onSubmit={() => save.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" icon="check" loading={save.isPending}>
            {t('complaint.link')}
          </Button>
        </>
      }
    >
      <Field label={t('complaint.linkKind')}>
        {() => <Segmented mode="radio" block ariaLabel={t('complaint.linkKind')} options={kinds.map((k) => ({ value: k, label: t(`complaint.kind.${k}` as MessageKey) }))} value={kind} onChange={setKind} />}
      </Field>
      <Field label={t('inspect.number')} error={errors.number ?? errors.id} hint={t(`complaint.linkHint.${kind}` as MessageKey)}>
        {(p) => <TextInput {...p} value={number} onChange={(e) => setNumber(e.target.value)} maxLength={40} autoComplete="off" />}
      </Field>
    </Modal>
  );
}

/** Raise an NCR for the goods the customer returned (quantity and where they are held). */
export function ComplaintNcrDialog({ complaint: c, onDone, onConflict, onClose }: DialogProps) {
  const api = useApi();
  const t = useT();
  const client = useQueryClient();
  const { errors, onError } = useFormErrors(onConflict);
  const [quantity, setQuantity] = useState<number | null>(c.quantity);
  const [location, setLocation] = useState('');
  const save = useMutation({
    mutationFn: () => api.raiseComplaintNcr(c.id, { quantity, location: location.trim() }),
    onSuccess: (x) => {
      void client.invalidateQueries({ queryKey: qk.ncrs() });
      onDone(x);
    },
    onError,
  });
  return (
    <Modal
      title={t('ncr.new')}
      subtitle={`${c.number} · ${[c.itemNo, c.itemName].filter(Boolean).join(' ')}`}
      onClose={onClose}
      onSubmit={() => save.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" icon="flag" loading={save.isPending}>
            {t('ncr.raise')}
          </Button>
        </>
      }
    >
      <div className="form-row">
        <Field label={t('ncr.quantityHeld')} error={errors.quantity}>
          {(p) => <NumberValueInput {...p} value={quantity} onNumberChange={setQuantity} />}
        </Field>
        <Field label={t('ncr.unit')} optional>
          {(p) => <TextInput {...p} value={c.unit} disabled readOnly />}
        </Field>
      </div>
      <Field label={t('ncr.location')} error={errors.location} hint={t('ncr.locationHint')}>
        {(p) => <TextInput {...p} value={location} onChange={(e) => setLocation(e.target.value)} maxLength={200} />}
      </Field>
    </Modal>
  );
}
