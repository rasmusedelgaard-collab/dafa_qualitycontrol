import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import type { Concession, CreateConcessionInput, CreateNcrInput, Id, Ncr, NcrDisposition } from '../../api/types';
import { qk, useApi, useLookups, useSites } from '../../app/context';
import { Button, Field, Modal, NumberValueInput, Segmented, Select, Textarea, TextInput, useToast } from '../../components';
import { useT, type MessageKey } from '../../i18n';
import { fieldErrors, isConflict } from '../../lib/errors';
import { NCR_DISPOSITIONS, utcToday } from './labels';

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

function DateInput({ label, value, onChange, error, min, max, optional }: { label: string; value: string; onChange: (v: string) => void; error?: string; min?: string; max?: string; optional?: boolean }) {
  return (
    <Field label={label} error={error} optional={optional}>
      {(p) => <input {...p} type="date" className={`input${error ? ' input--invalid' : ''}`} min={min} max={max} value={value} onChange={(e) => onChange(e.target.value)} />}
    </Field>
  );
}

/** Where an NCR or concession comes from: a defect on an inspection, the inspection, or an NCR. */
export interface FlowSource {
  inspectionId?: Id;
  defectId?: Id;
  ncrId?: Id;
  siteId: Id;
  /** What the user sees as the source ("QC-2026-00012 · Cracked flange"). */
  label: string;
  quantity?: number;
  unit?: string;
}

/** Raise an NCR: from a defect on hold, from an inspection, or by hand (site and item typed in). */
export function NewNcrDialog({ source, onClose }: { source?: FlowSource; onClose: () => void }) {
  const api = useApi();
  const t = useT();
  const navigate = useNavigate();
  const client = useQueryClient();
  const sites = useSites();
  const { suppliers } = useLookups();
  const { errors, onError } = useFormErrors();
  const [siteId, setSiteId] = useState<Id>(source?.siteId ?? sites[0]?.id ?? '');
  const [itemNo, setItemNo] = useState('');
  const [itemName, setItemName] = useState('');
  const [orderNo, setOrderNo] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [quantity, setQuantity] = useState<number | null>(source?.quantity ?? null);
  const [unit, setUnit] = useState(source?.unit ?? 'pcs');
  const [location, setLocation] = useState('');
  const [heldSince, setHeldSince] = useState('');
  const [description, setDescription] = useState('');
  const create = useMutation({
    mutationFn: () => {
      const input: CreateNcrInput = {
        defectId: source?.defectId ?? null,
        inspectionId: source?.defectId ? null : (source?.inspectionId ?? null),
        siteId: source ? null : siteId,
        supplierId: source ? null : supplierId || null,
        orderNo: source ? null : orderNo.trim() || null,
        itemNo: source ? null : itemNo.trim() || null,
        itemName: source ? null : itemName.trim() || null,
        quantity,
        unit: unit.trim() || null,
        location: location.trim(),
        heldSince: heldSince || null,
        description: description.trim() || null,
      };
      return api.createNcr(input);
    },
    onSuccess: (n) => {
      void client.invalidateQueries({ queryKey: qk.ncrs() });
      void client.invalidateQueries({ queryKey: qk.inspections() });
      onClose();
      navigate(`/ncr/${n.id}`);
    },
    onError,
  });
  return (
    <Modal
      title={t('ncr.new')}
      subtitle={source?.label}
      onClose={onClose}
      onSubmit={() => create.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" icon="flag" loading={create.isPending}>
            {t('ncr.raise')}
          </Button>
        </>
      }
    >
      {!source ? (
        <>
          {sites.length > 1 ? (
            <Field label={t('common.site')} error={errors.siteId}>
              {(p) => <Select {...p} options={sites.map((s) => ({ value: s.id, label: `${s.code} – ${s.name}` }))} value={siteId} onChange={(e) => setSiteId(e.target.value)} />}
            </Field>
          ) : null}
          <div className="form-row">
            <Field label={t('inspect.itemNo')} error={errors.itemNo}>
              {(p) => <TextInput {...p} value={itemNo} onChange={(e) => setItemNo(e.target.value)} maxLength={64} />}
            </Field>
            <Field label={t('inspect.orderNo')} optional>
              {(p) => <TextInput {...p} value={orderNo} onChange={(e) => setOrderNo(e.target.value)} maxLength={64} />}
            </Field>
          </div>
          <Field label={t('inspect.itemName')} optional>
            {(p) => <TextInput {...p} value={itemName} onChange={(e) => setItemName(e.target.value)} maxLength={300} />}
          </Field>
          <Field label={t('defect.supplier')} optional>
            {(p) => <Select {...p} placeholder={t('common.none')} options={suppliers.map((s) => ({ value: s.id, label: `${s.name} (${s.number})` }))} value={supplierId} onChange={(e) => setSupplierId(e.target.value)} />}
          </Field>
        </>
      ) : null}
      <div className="form-row">
        <Field label={t('ncr.quantityHeld')} error={errors.quantity} optional={!!source}>
          {(p) => <NumberValueInput {...p} value={quantity} onNumberChange={setQuantity} />}
        </Field>
        <Field label={t('ncr.unit')} optional>
          {(p) => <TextInput {...p} value={unit} onChange={(e) => setUnit(e.target.value)} maxLength={16} />}
        </Field>
      </div>
      <Field label={t('ncr.location')} error={errors.location} hint={t('ncr.locationHint')}>
        {(p) => <TextInput {...p} value={location} onChange={(e) => setLocation(e.target.value)} maxLength={200} />}
      </Field>
      <DateInput label={t('ncr.heldSince')} value={heldSince} onChange={setHeldSince} error={errors.heldSince} max={utcToday()} optional />
      <Field label={t('ncr.description')} error={errors.description} optional={!!source}>
        {(p) => <Textarea {...p} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={4000} />}
      </Field>
    </Modal>
  );
}

/** Change what is on hold (open or in review). */
export function EditNcrDialog({ ncr, onDone, onConflict, onClose }: { ncr: Ncr; onDone: (n: Ncr) => void; onConflict: (e: unknown) => void; onClose: () => void }) {
  const api = useApi();
  const t = useT();
  const { errors, onError } = useFormErrors(onConflict);
  const [quantity, setQuantity] = useState<number | null>(ncr.quantity);
  const [unit, setUnit] = useState(ncr.unit);
  const [location, setLocation] = useState(ncr.location);
  const [heldSince, setHeldSince] = useState(ncr.heldSince);
  const [description, setDescription] = useState(ncr.description);
  const save = useMutation({
    mutationFn: () => api.updateNcr(ncr.id, { version: ncr.version, quantity: quantity ?? 0, unit, location: location.trim(), heldSince, description: description.trim() }),
    onSuccess: (n) => (onDone(n), onClose()),
    onError,
  });
  return (
    <Modal
      title={t('ncr.edit')}
      subtitle={ncr.number}
      onClose={onClose}
      onSubmit={() => save.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="form-row">
        <Field label={t('ncr.quantityHeld')} error={errors.quantity}>
          {(p) => <NumberValueInput {...p} value={quantity} onNumberChange={setQuantity} />}
        </Field>
        <Field label={t('ncr.unit')}>{(p) => <TextInput {...p} value={unit} onChange={(e) => setUnit(e.target.value)} maxLength={16} />}</Field>
      </div>
      <Field label={t('ncr.location')} error={errors.location}>
        {(p) => <TextInput {...p} value={location} onChange={(e) => setLocation(e.target.value)} maxLength={200} />}
      </Field>
      <DateInput label={t('ncr.heldSince')} value={heldSince} onChange={setHeldSince} error={errors.heldSince} max={utcToday()} />
      <Field label={t('ncr.description')} error={errors.description}>
        {(p) => <Textarea {...p} rows={4} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={4000} />}
      </Field>
    </Modal>
  );
}

/** A board member's recommendation, or the QC manager's decision (with the board's answers in view). */
export function DispositionDialog({ ncr, mode, onDone, onConflict, onClose }: { ncr: Ncr; mode: 'recommend' | 'decide'; onDone: (n: Ncr) => void; onConflict: (e: unknown) => void; onClose: () => void }) {
  const api = useApi();
  const t = useT();
  const { errors, onError } = useFormErrors(onConflict);
  const mine = ncr.reviews.find((r) => r.recommendation);
  const [value, setValue] = useState<NcrDisposition | null>(mode === 'decide' ? (mine?.recommendation ?? null) : null);
  const [comment, setComment] = useState('');
  const send = useMutation({
    mutationFn: () =>
      mode === 'recommend'
        ? api.recommendNcr(ncr.id, { recommendation: value!, comment: comment.trim() || null })
        : api.decideNcr(ncr.id, { version: ncr.version, disposition: value!, comment: comment.trim() || null }),
    onSuccess: (n) => (onDone(n), onClose()),
    onError,
  });
  const useAsIsBlocked = mode === 'decide' && value === 'UseAsIs' && ncr.concessionStatus !== 'Approved';
  return (
    <Modal
      title={mode === 'recommend' ? t('ncr.recommend') : t('ncr.decide')}
      subtitle={ncr.number}
      onClose={onClose}
      onSubmit={() => send.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" icon="check" disabled={!value || useAsIsBlocked} loading={send.isPending}>
            {mode === 'recommend' ? t('ncr.recommend') : t('ncr.decide')}
          </Button>
        </>
      }
    >
      <Field label={t('ncr.disposition')} error={errors.disposition ?? errors.recommendation}>
        {(p) => (
          <Select
            {...p}
            placeholder={t('ncr.chooseDisposition')}
            options={NCR_DISPOSITIONS.map((d) => ({ value: d, label: t(`disposition.${d}` as MessageKey) }))}
            value={value ?? ''}
            onChange={(e) => setValue((e.target.value || null) as NcrDisposition | null)}
          />
        )}
      </Field>
      {useAsIsBlocked ? <p className="caption flow-warning">{t('ncr.useAsIsNeedsConcession')}</p> : null}
      {mode === 'decide' && ncr.reviews.some((r) => r.recommendation) ? (
        <ul className="flow-reviews flow-reviews--compact">
          {ncr.reviews
            .filter((r) => r.recommendation)
            .map((r) => (
              <li key={r.id}>
                <strong>{t(`board.${r.role}` as MessageKey)}</strong> · {r.userName}: {t(`disposition.${r.recommendation}` as MessageKey)}
              </li>
            ))}
        </ul>
      ) : null}
      <Field label={t('inspect.comment')} optional error={errors.comment}>
        {(p) => <Textarea {...p} rows={3} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} />}
      </Field>
    </Modal>
  );
}

/** A comment and a confirm: close an NCR. */
export function CloseNcrDialog({ ncr, onDone, onConflict, onClose }: { ncr: Ncr; onDone: (n: Ncr) => void; onConflict: (e: unknown) => void; onClose: () => void }) {
  const api = useApi();
  const t = useT();
  const { onError } = useFormErrors(onConflict);
  const [comment, setComment] = useState('');
  const send = useMutation({ mutationFn: () => api.closeNcr(ncr.id, { version: ncr.version, comment: comment.trim() || null }), onSuccess: (n) => (onDone(n), onClose()), onError });
  return (
    <Modal
      title={t('ncr.close')}
      subtitle={ncr.number}
      onClose={onClose}
      onSubmit={() => send.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" icon="check" loading={send.isPending}>
            {t('ncr.close')}
          </Button>
        </>
      }
    >
      <Field label={t('ncr.closureComment')} optional>
        {(p) => <Textarea {...p} rows={3} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} />}
      </Field>
    </Modal>
  );
}

/** Ask to use material outside specification: from an inspection, a defect, an NCR, or by hand. */
export function NewConcessionDialog({ source, onClose, onNcr }: { source?: FlowSource; onClose: () => void; onNcr?: (n: Ncr) => void }) {
  const api = useApi();
  const t = useT();
  const navigate = useNavigate();
  const client = useQueryClient();
  const sites = useSites();
  const { suppliers } = useLookups();
  const { errors, onError } = useFormErrors();
  const [siteId, setSiteId] = useState<Id>(source?.siteId ?? sites[0]?.id ?? '');
  const [itemNo, setItemNo] = useState('');
  const [itemName, setItemName] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [lotNo, setLotNo] = useState('');
  const [quantity, setQuantity] = useState<number | null>(source?.quantity ?? null);
  const [unit, setUnit] = useState(source?.unit ?? 'pcs');
  const [deviation, setDeviation] = useState('');
  const [reason, setReason] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [validQuantity, setValidQuantity] = useState<number | null>(null);
  const [customer, setCustomer] = useState(false);
  const [customerRef, setCustomerRef] = useState('');
  const create = useMutation({
    mutationFn: async (): Promise<{ concession?: Concession; ncr?: Ncr }> => {
      const input: CreateConcessionInput = {
        inspectionId: source?.inspectionId ?? null,
        defectId: source?.defectId ?? null,
        siteId: source ? null : siteId,
        supplierId: source ? null : supplierId || null,
        itemNo: source ? null : itemNo.trim() || null,
        itemName: source ? null : itemName.trim() || null,
        lotNo: lotNo.trim() || null,
        quantity: quantity ?? 0,
        unit: unit.trim() || null,
        deviation: deviation.trim(),
        reason: reason.trim(),
        validUntil: validUntil || null,
        validQuantity,
        customerApprovalNeeded: customer,
        customerReference: customer ? customerRef.trim() || null : null,
      };
      if (source?.ncrId) return { ncr: await api.requestNcrConcession(source.ncrId, input) };
      return { concession: await api.createConcession(input) };
    },
    onSuccess: (r) => {
      void client.invalidateQueries({ queryKey: qk.concessions() });
      void client.invalidateQueries({ queryKey: qk.inspections() });
      onClose();
      if (r.ncr) onNcr?.(r.ncr);
      else if (r.concession) navigate(`/concessions/${r.concession.id}`);
    },
    onError,
  });
  return (
    <Modal
      title={t('concession.new')}
      subtitle={source?.label}
      wide
      onClose={onClose}
      onSubmit={() => create.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" icon="send" loading={create.isPending}>
            {t('concession.request')}
          </Button>
        </>
      }
    >
      {!source ? (
        <>
          {sites.length > 1 ? (
            <Field label={t('common.site')} error={errors.siteId}>
              {(p) => <Select {...p} options={sites.map((s) => ({ value: s.id, label: `${s.code} – ${s.name}` }))} value={siteId} onChange={(e) => setSiteId(e.target.value)} />}
            </Field>
          ) : null}
          <div className="form-row">
            <Field label={t('inspect.itemNo')} error={errors.itemNo}>
              {(p) => <TextInput {...p} value={itemNo} onChange={(e) => setItemNo(e.target.value)} maxLength={64} />}
            </Field>
            <Field label={t('inspect.itemName')} optional>
              {(p) => <TextInput {...p} value={itemName} onChange={(e) => setItemName(e.target.value)} maxLength={300} />}
            </Field>
          </div>
          <Field label={t('defect.supplier')} optional>
            {(p) => <Select {...p} placeholder={t('common.none')} options={suppliers.map((s) => ({ value: s.id, label: `${s.name} (${s.number})` }))} value={supplierId} onChange={(e) => setSupplierId(e.target.value)} />}
          </Field>
        </>
      ) : null}
      <div className="form-row form-row--3">
        <Field label={t('concession.lot')} optional>
          {(p) => <TextInput {...p} value={lotNo} onChange={(e) => setLotNo(e.target.value)} maxLength={64} />}
        </Field>
        <Field label={t('concession.quantity')} error={errors.quantity}>
          {(p) => <NumberValueInput {...p} value={quantity} onNumberChange={setQuantity} />}
        </Field>
        <Field label={t('ncr.unit')} optional>
          {(p) => <TextInput {...p} value={unit} onChange={(e) => setUnit(e.target.value)} maxLength={16} />}
        </Field>
      </div>
      <Field label={t('concession.deviation')} error={errors.deviation} hint={t('concession.deviationHint')}>
        {(p) => <Textarea {...p} rows={2} value={deviation} onChange={(e) => setDeviation(e.target.value)} maxLength={2000} />}
      </Field>
      <Field label={t('concession.reason')} error={errors.reason}>
        {(p) => <Textarea {...p} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={2000} />}
      </Field>
      <p className="caption">{t('concession.validityHelp')}</p>
      <div className="form-row">
        <DateInput label={t('concession.validUntil')} value={validUntil} onChange={setValidUntil} error={errors.validUntil} min={utcToday()} optional />
        <Field label={t('concession.validQuantity')} error={errors.validQuantity} optional>
          {(p) => <NumberValueInput {...p} value={validQuantity} onNumberChange={setValidQuantity} />}
        </Field>
      </div>
      <label className="flow-check">
        <input type="checkbox" checked={customer} onChange={(e) => setCustomer(e.target.checked)} />
        <span>{t('concession.customerNeeded')}</span>
      </label>
      {customer ? (
        <Field label={t('concession.customerRef')} optional error={errors.customerReference}>
          {(p) => <TextInput {...p} value={customerRef} onChange={(e) => setCustomerRef(e.target.value)} maxLength={100} />}
        </Field>
      ) : null}
    </Modal>
  );
}

/** Approve or reject a concession (first or second approval). */
export function ConcessionDecisionDialog({ concession: c, onDone, onConflict, onClose }: { concession: Concession; onDone: (c: Concession) => void; onConflict: (e: unknown) => void; onClose: () => void }) {
  const api = useApi();
  const t = useT();
  const { errors, onError } = useFormErrors(onConflict);
  const [decision, setDecision] = useState<'Approve' | 'Reject'>('Approve');
  const [comment, setComment] = useState('');
  const send = useMutation({ mutationFn: () => api.decideConcession(c.id, { version: c.version, decision, comment: comment.trim() || null }), onSuccess: (x) => (onDone(x), onClose()), onError });
  const second = c.status === 'SecondApproval';
  return (
    <Modal
      title={second ? t('approval2.give') : t('concession.decide')}
      subtitle={c.number}
      onClose={onClose}
      onSubmit={() => send.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant={decision === 'Reject' ? 'danger' : undefined} icon="check" disabled={decision === 'Reject' && !comment.trim()} loading={send.isPending}>
            {decision === 'Reject' ? t('concession.reject') : t('concession.approve')}
          </Button>
        </>
      }
    >
      {/* Round 5: the comment first (with the focus), so on a phone it sits above the keyboard with the buttons. */}
      <Field label={t('inspect.comment')} optional={decision === 'Approve'} error={errors.comment}>
        {(p) => <Textarea {...p} rows={3} data-autofocus value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} />}
      </Field>
      <Segmented<'Approve' | 'Reject'>
        mode="radio"
        block
        ariaLabel={t('concession.decide')}
        options={[
          { value: 'Approve', label: t('concession.approve') },
          { value: 'Reject', label: t('concession.reject') },
        ]}
        value={decision}
        onChange={setDecision}
      />
      {!second && c.secondApprovalNeeded && decision === 'Approve' ? <p className="caption">{t('concession.secondNote')}</p> : null}
    </Modal>
  );
}
