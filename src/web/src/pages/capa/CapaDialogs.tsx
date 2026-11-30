import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import type { Capa, CapaAction, CapaActionKind, CreateCapaInput, Id, Severity, UpdateCapaInput } from '../../api/types';
import { CAPA_ACTION_KINDS, SEVERITIES } from '../../api/types';
import { qk, useApi, useLookups, useMe, useSites } from '../../app/context';
import { Button, Field, Modal, Segmented, Select, Textarea, TextInput, useToast } from '../../components';
import { useT, type MessageKey } from '../../i18n';
import { fieldErrors, isConflict } from '../../lib/errors';
import { useOwnerOptions, utcInDays, utcToday } from './labels';
import { recordAccepted } from '../ai/aiStatus';

/** The last day a due date may be set to (API: at most two years ahead). */
const maxDue = () => utcInDays(730);

/**
 * Errors of a CAPA form: 409 is passed on (the page reloads the CAPA), 400 field errors are shown
 * at the fields, anything else as a toast.
 */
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

function DateField({ label, value, onChange, error, disabled, hint }: { label: string; value: string; onChange: (v: string) => void; error?: string; disabled?: boolean; hint?: string }) {
  return (
    <Field label={label} error={error} hint={hint}>
      {(p) => <input {...p} type="date" className={`input${error ? ' input--invalid' : ''}`} min={disabled ? undefined : utcToday()} max={maxDue()} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />}
    </Field>
  );
}

function SeverityField({ value, onChange }: { value: Severity; onChange: (v: Severity) => void }) {
  const t = useT();
  return (
    <div className="field">
      <span className="field__label">{t('defect.severity')}</span>
      <Segmented<Severity> mode="radio" ariaLabel={t('defect.severity')} options={SEVERITIES.map((s) => ({ value: s, label: t(`severity.${s}`) }))} value={value} onChange={onChange} />
    </div>
  );
}

/** A defect a CAPA is raised from (from the inspection's defects or the defect list). */
export interface CapaDefectSource {
  id: Id;
  siteId: Id;
  severity: Severity;
  /** The defect as the user reads it; the CAPA title starts with it. */
  label: string;
  inspectionNumber: string;
}

/** An inspection a CAPA is raised from without a defect (site and supplier come from it). */
export interface CapaInspectionSource {
  id: Id;
  siteId: Id;
  number: string;
}

/**
 * Raise a CAPA: standalone (choose the site) or from a defect (site, inspection, supplier and
 * severity come from the defect; an empty problem is filled in by the API). Opens the new CAPA.
 * A defect that already has a CAPA links to it instead of offering a second one.
 */
export function NewCapaDialog({ defect, inspection, onClose }: { defect?: CapaDefectSource; inspection?: CapaInspectionSource; onClose: () => void }) {
  const api = useApi();
  const me = useMe();
  const t = useT();
  const toast = useToast();
  const client = useQueryClient();
  const navigate = useNavigate();
  const sites = useSites();
  const { suppliers } = useLookups();
  const [siteId, setSiteId] = useState<Id>(defect?.siteId ?? inspection?.siteId ?? (sites.length === 1 ? sites[0]!.id : (sites.find((s) => me.siteIds.includes(s.id))?.id ?? '')));
  const [title, setTitle] = useState(defect?.label.slice(0, 200) ?? '');
  const [problem, setProblem] = useState('');
  const [severity, setSeverity] = useState<Severity>(defect?.severity ?? 'Major');
  const owners = useOwnerOptions(siteId);
  const [ownerId, setOwnerId] = useState<Id>(me.id);
  const [dueDate, setDueDate] = useState(utcInDays(30));
  const [supplierId, setSupplierId] = useState<Id>('');
  const existing = useQuery({ queryKey: qk.capas('defect', defect?.id), queryFn: () => api.getCapas({ defectId: defect!.id, pageSize: 1 }), enabled: !!defect });
  // 409: someone raised a CAPA for this defect meanwhile; reload it so the dialog links to it.
  const { errors, onError } = useFormErrors(defect ? () => void existing.refetch() : undefined);
  const linked = existing.data?.items[0];

  const create = useMutation({
    mutationFn: () => {
      const input: CreateCapaInput = {
        defectId: defect?.id ?? null,
        inspectionId: !defect && inspection ? inspection.id : null,
        siteId: defect || inspection ? null : siteId || null,
        title: title.trim() || null,
        problem: problem.trim() || null,
        severity,
        ownerId: ownerId || null,
        dueDate: dueDate || null,
        supplierId: defect || inspection ? null : supplierId || null,
      };
      return api.createCapa(input);
    },
    onSuccess: (c) => {
      client.setQueryData(qk.capas(c.id), c);
      void client.invalidateQueries({ queryKey: qk.capas(), predicate: (q) => q.queryKey[1] !== c.id });
      void client.invalidateQueries({ queryKey: qk.inspections() });
      toast.show(t('capa.raised', { number: c.number }));
      onClose();
      navigate(`/capa/${c.id}`);
    },
    onError,
  });

  if (linked) {
    return (
      <Modal
        title={t('capa.raise')}
        subtitle={defect?.label}
        onClose={onClose}
        footer={
          <Button variant="secondary" onClick={onClose}>
            {t('common.close')}
          </Button>
        }
      >
        <p>{t('capa.alreadyRaised')}</p>
        <p>
          <Link className="link-btn" to={`/capa/${linked.id}`} onClick={onClose}>
            {linked.number}: {linked.title}
          </Link>
        </p>
      </Modal>
    );
  }

  return (
    <Modal
      wide
      title={defect || inspection ? t('capa.raise') : t('capa.new')}
      subtitle={defect ? `${defect.inspectionNumber} · ${defect.label}` : inspection ? `${inspection.number} · ${t('capa.fromInspection')}` : undefined}
      onClose={onClose}
      onSubmit={() => create.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" icon="check" loading={create.isPending} disabled={existing.isLoading}>
            {t('capa.raise')}
          </Button>
        </>
      }
    >
      <div className="capa-form">
        {!defect && !inspection && sites.length > 1 ? (
          <Field label={t('common.site')} error={errors.siteId}>
            {(p) => (
              <Select
                {...p}
                placeholder=""
                options={sites.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))}
                value={siteId}
                onChange={(e) => {
                  setSiteId(e.target.value);
                  setOwnerId(me.id);
                }}
              />
            )}
          </Field>
        ) : null}
        <Field label={t('capa.titleField')} error={errors.title}>
          {(p) => <TextInput {...p} maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />}
        </Field>
        <Field label={t('capa.problem')} optional={!!defect || !!inspection} hint={defect ? t('capa.problemFromDefect') : t('capa.problemHelp')} error={errors.problem}>
          {(p) => <Textarea {...p} rows={4} value={problem} onChange={(e) => setProblem(e.target.value)} />}
        </Field>
        <SeverityField value={severity} onChange={setSeverity} />
        <div className="form-row">
          <Field label={t('capa.owner')} error={errors.ownerId}>
            {(p) => <Select {...p} placeholder="" options={owners} value={owners.some((o) => o.value === ownerId) ? ownerId : ''} onChange={(e) => setOwnerId(e.target.value)} />}
          </Field>
          <DateField label={t('capa.dueDate')} value={dueDate} onChange={setDueDate} error={errors.dueDate} />
        </div>
        {!defect && !inspection ? (
          <Field label={t('defect.supplier')} optional error={errors.supplierId}>
            {(p) => <Select {...p} placeholder={t('capa.noSupplierOption')} options={suppliers.filter((s) => s.isActive).map((s) => ({ value: s.id, label: s.name }))} value={supplierId} onChange={(e) => setSupplierId(e.target.value)} />}
          </Field>
        ) : null}
      </div>
    </Modal>
  );
}

interface CapaDialogProps {
  capa: Capa;
  onDone: (next: Capa) => void;
  /** 409 and other conflicts: the page reloads the CAPA. */
  onConflict: (e: unknown) => void;
  onClose: () => void;
}

/** The full update the API expects, from the CAPA as it is, with changes on top. */
function updateInput(c: Capa, patch: Partial<UpdateCapaInput> = {}): UpdateCapaInput {
  return {
    version: c.version,
    title: c.title,
    problem: c.problem,
    rootCause: c.rootCause,
    severity: c.severity,
    ownerId: null,
    dueDate: null,
    supplierId: c.supplierId,
    supplierEscalated: c.supplierEscalated,
    supplierReference: c.supplierReference,
    ...patch,
  };
}

/** Title, problem, root cause, severity and supplier; owner and due date for QC managers (`canAssign`). */
export function EditCapaDialog({ capa, onDone, onConflict, onClose, focus, suggestedRootCause }: CapaDialogProps & { focus?: 'rootCause'; suggestedRootCause?: string }) {
  const api = useApi();
  const t = useT();
  const { suppliers } = useLookups();
  const [title, setTitle] = useState(capa.title);
  const [problem, setProblem] = useState(capa.problem);
  // Release 4, batch I: an AI suggestion fills the root cause; saving it is recorded in the audit log.
  const [rootCause, setRootCause] = useState(suggestedRootCause ?? capa.rootCause ?? '');
  const [severity, setSeverity] = useState<Severity>(capa.severity);
  const owners = useOwnerOptions(capa.siteId, capa.ownerId);
  const [ownerId, setOwnerId] = useState<Id>(capa.ownerId);
  const [dueDate, setDueDate] = useState(capa.dueDate);
  const [supplierId, setSupplierId] = useState<Id>(capa.supplierId ?? '');
  const { errors, onError } = useFormErrors(onConflict);
  const assign = capa.can.canAssign;
  const save = useMutation({
    mutationFn: () =>
      api.updateCapa(
        capa.id,
        updateInput(capa, {
          title: title.trim(),
          problem: problem.trim(),
          rootCause: rootCause.trim() || null,
          severity,
          ownerId: assign && ownerId !== capa.ownerId ? ownerId : null,
          dueDate: assign && dueDate !== capa.dueDate ? dueDate : null,
          supplierId: supplierId || null,
          // Escalation needs a supplier: removing the supplier withdraws it.
          supplierEscalated: !!supplierId && capa.supplierEscalated,
          supplierReference: supplierId ? capa.supplierReference : null,
        }),
      ),
    onSuccess: (next) => {
      if (suggestedRootCause && rootCause.trim()) {
        recordAccepted(api, { kind: 'rootCause', entityType: 'Capa', entityId: capa.id, text: rootCause.trim(), edited: rootCause.trim() !== suggestedRootCause.trim() });
      }
      onDone(next);
      onClose();
    },
    onError,
  });
  return (
    <Modal
      wide
      title={t('capa.editTitle')}
      subtitle={capa.number}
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
      <div className="capa-form">
        <Field label={t('capa.titleField')} error={errors.title}>
          {(p) => <TextInput {...p} maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />}
        </Field>
        <Field label={t('capa.problem')} error={errors.problem}>
          {(p) => <Textarea {...p} rows={4} value={problem} onChange={(e) => setProblem(e.target.value)} />}
        </Field>
        <Field label={t('capa.rootCause')} optional hint={suggestedRootCause ? t('ai.fromSuggestion') : t('capa.rootCauseHelp')} error={errors.rootCause}>
          {(p) => <Textarea {...p} rows={4} value={rootCause} data-autofocus={focus === 'rootCause' ? true : undefined} onChange={(e) => setRootCause(e.target.value)} />}
        </Field>
        <SeverityField value={severity} onChange={setSeverity} />
        <div className="form-row">
          <Field label={t('capa.owner')} error={errors.ownerId} hint={assign ? undefined : t('capa.assignHint')}>
            {(p) => <Select {...p} options={owners} value={ownerId} disabled={!assign} onChange={(e) => setOwnerId(e.target.value)} />}
          </Field>
          <DateField label={t('capa.dueDate')} value={dueDate} onChange={setDueDate} disabled={!assign} error={errors.dueDate} />
        </div>
        <Field label={t('defect.supplier')} optional error={errors.supplierId}>
          {(p) => <Select {...p} placeholder={t('capa.noSupplierOption')} options={suppliers.filter((s) => s.isActive || s.id === capa.supplierId).map((s) => ({ value: s.id, label: s.name }))} value={supplierId} onChange={(e) => setSupplierId(e.target.value)} />}
        </Field>
      </div>
    </Modal>
  );
}

/** Mark the CAPA as escalated to its supplier, with the supplier's reference (e.g. their 8D number). */
export function EscalationDialog({ capa, onDone, onConflict, onClose }: CapaDialogProps) {
  const api = useApi();
  const t = useT();
  // Opened to escalate (or to change the reference of an escalated CAPA): ticked; untick to withdraw.
  const [escalated, setEscalated] = useState(true);
  const [reference, setReference] = useState(capa.supplierReference ?? '');
  const { errors, onError } = useFormErrors(onConflict);
  const save = useMutation({
    mutationFn: () => api.updateCapa(capa.id, updateInput(capa, { supplierEscalated: escalated, supplierReference: reference.trim() || null })),
    onSuccess: (next) => (onDone(next), onClose()),
    onError,
  });
  return (
    <Modal
      title={t('capa.escalation')}
      subtitle={capa.supplierName ?? undefined}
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
      <div className="capa-form">
        <label className="check">
          <input type="checkbox" checked={escalated} onChange={(e) => setEscalated(e.target.checked)} />
          {t('capa.escalatedCheck')}
        </label>
        {errors.supplierEscalated ? <span className="field__error">{errors.supplierEscalated}</span> : null}
        <Field label={t('capa.supplierReference')} optional hint={t('capa.supplierReferenceHelp')} error={errors.supplierReference}>
          {(p) => <TextInput {...p} maxLength={100} value={reference} onChange={(e) => setReference(e.target.value)} />}
        </Field>
      </div>
    </Modal>
  );
}

/** Add or change an action: kind, what to do, owner (people of the site) and due date. */
export function ActionDialog({ capa, action, kind, suggested, onDone, onConflict, onClose }: CapaDialogProps & { action?: CapaAction; kind?: CapaActionKind; suggested?: { kind: CapaActionKind; description: string } }) {
  const api = useApi();
  const t = useT();
  const [k, setK] = useState<CapaActionKind>(action?.kind ?? suggested?.kind ?? kind ?? 'Corrective');
  const [description, setDescription] = useState(action?.description ?? suggested?.description ?? '');
  const owners = useOwnerOptions(capa.siteId, action?.ownerId ?? capa.ownerId);
  const [ownerId, setOwnerId] = useState<Id>(action?.ownerId ?? capa.ownerId);
  const [dueDate, setDueDate] = useState(action?.dueDate ?? (capa.dueDate < utcToday() ? utcInDays(7) : capa.dueDate));
  const { errors, onError } = useFormErrors(onConflict);
  const input = () => ({ kind: k, description: description.trim(), ownerId, dueDate });
  const save = useMutation({
    mutationFn: () => (action ? api.updateCapaAction(capa.id, action.id, input()) : api.addCapaAction(capa.id, input())),
    onSuccess: (next) => {
      if (suggested && !action) {
        recordAccepted(api, { kind: 'action', entityType: 'Capa', entityId: capa.id, text: `${k}: ${description.trim()}`, edited: k !== suggested.kind || description.trim() !== suggested.description.trim() });
      }
      onDone(next);
      onClose();
    },
    onError,
  });
  const remove = useMutation({ mutationFn: () => api.deleteCapaAction(capa.id, action!.id), onSuccess: (next) => (onDone(next), onClose()), onError });
  return (
    <Modal
      title={action ? t('capa.editAction') : t('capa.addAction')}
      subtitle={capa.number}
      onClose={onClose}
      onSubmit={() => save.mutate()}
      footer={
        <>
          {action ? (
            <Button variant="danger" icon="trash" loading={remove.isPending} onClick={() => remove.mutate()}>
              {t('capa.deleteAction')}
            </Button>
          ) : null}
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" icon="check" disabled={!description.trim()} loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="capa-form">
        <div className="field">
          <span className="field__label">{t('capa.actionKind')}</span>
          <Segmented<CapaActionKind> mode="radio" block ariaLabel={t('capa.actionKind')} options={CAPA_ACTION_KINDS.map((x) => ({ value: x, label: t(`capa.kind.${x}` as MessageKey) }))} value={k} onChange={setK} />
          <span className="field__hint">{t(`capa.kindHelp.${k}` as MessageKey)}</span>
        </div>
        <Field label={t('capa.actionDescription')} hint={suggested && !action ? t('ai.fromSuggestion') : undefined} error={errors.description}>
          {(p) => <Textarea {...p} rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />}
        </Field>
        <div className="form-row">
          <Field label={t('capa.owner')} error={errors.ownerId}>
            {(p) => <Select {...p} options={owners} value={ownerId} onChange={(e) => setOwnerId(e.target.value)} />}
          </Field>
          <DateField label={t('capa.dueDate')} value={dueDate} onChange={setDueDate} error={errors.dueDate} />
        </div>
      </div>
    </Modal>
  );
}

/** Mark an action done, with an optional note on what was done. */
export function DoneDialog({ capa, action, onDone, onConflict, onClose }: CapaDialogProps & { action: CapaAction }) {
  const api = useApi();
  const t = useT();
  const [note, setNote] = useState('');
  const { errors, onError } = useFormErrors(onConflict);
  const save = useMutation({ mutationFn: () => api.completeCapaAction(capa.id, action.id, { done: true, note: note.trim() || null }), onSuccess: (next) => (onDone(next), onClose()), onError });
  return (
    <Modal
      title={t('capa.markDone')}
      subtitle={action.description}
      onClose={onClose}
      onSubmit={() => save.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" icon="check" loading={save.isPending}>
            {t('capa.markDone')}
          </Button>
        </>
      }
    >
      <Field label={t('capa.doneNote')} optional error={errors.note}>
        {(p) => <Textarea {...p} rows={3} value={note} onChange={(e) => setNote(e.target.value)} />}
      </Field>
    </Modal>
  );
}

/** A status change with a comment: send to verification (optional note), close (effectiveness) or send back (reason). */
export function TransitionDialog({ capa, kind, onDone, onConflict, onClose }: CapaDialogProps & { kind: 'submit' | 'close' | 'return' }) {
  const api = useApi();
  const t = useT();
  const [comment, setComment] = useState('');
  const { errors, onError } = useFormErrors(onConflict);
  const required = kind !== 'submit';
  const send = useMutation({
    mutationFn: () => {
      const input = { version: capa.version, comment: comment.trim() || null };
      return kind === 'submit' ? api.submitCapa(capa.id, input) : kind === 'close' ? api.closeCapa(capa.id, input) : api.returnCapa(capa.id, input);
    },
    onSuccess: (next) => (onDone(next), onClose()),
    onError,
  });
  const texts = {
    submit: { title: t('capa.submit'), label: t('capa.submitNote'), hint: t('capa.submitHelp') },
    close: { title: t('capa.close'), label: t('capa.closeComment'), hint: t('capa.closeHelp') },
    return: { title: t('capa.sendBack'), label: t('capa.sendBackReason'), hint: undefined },
  }[kind];
  return (
    <Modal
      title={texts.title}
      subtitle={`${capa.number} · ${capa.title}`}
      onClose={onClose}
      onSubmit={() => send.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" icon={kind === 'return' ? undefined : 'check'} disabled={required && !comment.trim()} loading={send.isPending}>
            {texts.title}
          </Button>
        </>
      }
    >
      <Field label={texts.label} optional={!required} hint={texts.hint} error={errors.comment}>
        {(p) => <Textarea {...p} rows={4} value={comment} onChange={(e) => setComment(e.target.value)} />}
      </Field>
    </Modal>
  );
}
