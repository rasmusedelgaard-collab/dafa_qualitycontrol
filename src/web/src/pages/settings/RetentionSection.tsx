// Admin: Settings › Data retention (T20). Retention periods, the rule per inspection type, what
// the next run would remove, the inspections waiting for review, and the switch that allows
// deletion at all (off until an admin turns it on). English, like the other admin screens.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import type { Id, RetentionAction, RetentionCounts, RetentionInput, RetentionOverview, RetentionType } from '../../api/types';
import { qk, useApi } from '../../app/context';
import { Button, Card, CardTitle, EmptyState, ErrorState, Field, Modal, NumberValueInput, Pill, Select, SkeletonRows, useToast } from '../../components';
import { formatDate, formatDateTime } from '../../lib/dates';
import { useUnsavedChanges } from '../../lib/appUpdate';
import { errorMessage, fieldErrors } from '../../lib/errors';

const ACTION_OPTIONS: { value: RetentionAction; label: string }[] = [
  { value: 'ReviewThenDelete', label: 'Review, then delete' },
  { value: 'DeleteAutomatically', label: 'Delete automatically' },
  { value: 'Keep', label: 'Keep' },
];

/** The kinds the preview counts, in the order shown. */
const KINDS: { key: keyof RetentionCounts; label: string; hint?: string }[] = [
  { key: 'inspections', label: 'Inspections', hint: 'with answers' },
  { key: 'defects', label: 'Defects' },
  { key: 'photos', label: 'Photos' },
  { key: 'signatures', label: 'Signatures' },
  { key: 'files', label: 'Files in the file store', hint: 'photos, drawings, signatures' },
  { key: 'capas', label: 'CAPAs' },
  { key: 'capaActions', label: 'CAPA actions' },
  { key: 'notifications', label: 'Notifications' },
  { key: 'outboxMessages', label: 'E-mails in the outbox' },
  { key: 'invitations', label: 'Supplier invitations' },
  { key: 'auditEvents', label: 'Audit log entries' },
  { key: 'documentRevisions', label: 'Superseded document revisions', hint: 'after 10 years, when no inspection uses them' },
  { key: 'complaints', label: 'Customer complaints', hint: 'closed, with photos' },
  { key: 'selfInspections', label: 'Supplier self-inspections', hint: 'reviewed or cancelled, with answers and photos' },
];

type Form = Omit<RetentionInput, 'types'> & { types: Record<Id, { years: number | null; action: RetentionAction }> };

function toForm(o: RetentionOverview): Form {
  return { ...o.settings, types: Object.fromEntries(o.types.map((t) => [t.id, { years: t.years, action: t.action }])) };
}

/** Settings › Data retention. */
export function RetentionSection() {
  const api = useApi();
  const overview = useQuery({ queryKey: qk.admin('retention'), queryFn: () => api.getRetention() });
  if (overview.isLoading) {
    return (
      <Card pad>
        <SkeletonRows rows={6} label="Loading data retention" />
      </Card>
    );
  }
  if (overview.isError || !overview.data) {
    return (
      <Card pad>
        <ErrorState onRetry={() => void overview.refetch()} />
      </Card>
    );
  }
  // Keyed on the saved settings so the form starts again from what the server holds after a save.
  return <RetentionForm key={JSON.stringify(overview.data.settings) + JSON.stringify(overview.data.types)} overview={overview.data} />;
}

function RetentionForm({ overview }: { overview: RetentionOverview }) {
  const api = useApi();
  const client = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState<Form>(() => toForm(overview));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirmOn, setConfirmOn] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const s = overview.settings;
  const d = overview.defaults;
  const dirty = JSON.stringify(form) !== JSON.stringify(toForm(overview));
  useUnsavedChanges(dirty);

  const refresh = () => {
    void client.invalidateQueries({ queryKey: qk.admin('retention') });
    void client.invalidateQueries({ queryKey: qk.admin('retention-review') });
    void client.invalidateQueries({ queryKey: qk.admin('audit') });
  };
  const save = useMutation({
    mutationFn: (value: Form) => api.saveRetention({ ...value, types: Object.entries(value.types).map(([id, r]) => ({ id, years: r.years, action: r.action })) }),
    onSuccess: (o) => {
      setErrors({});
      client.setQueryData(qk.admin('retention'), o);
      refresh();
      toast.show(o.settings.deletionEnabled ? 'Saved. Deletion is on: the daily run removes what has passed its period.' : 'Saved. Deletion is off: nothing is removed.');
    },
    onError: (e) => {
      const fields = fieldErrors(e);
      setErrors(fields);
      toast.show(Object.values(fields)[0] ?? errorMessage(e));
    },
  });
  const run = useMutation({
    mutationFn: () => api.runRetention(),
    onSuccess: (r) => {
      refresh();
      toast.show(r.message);
    },
    onError: (e) => toast.error(e),
  });

  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const setType = (id: Id, patch: Partial<{ years: number | null; action: RetentionAction }>) =>
    setForm((f) => ({ ...f, types: { ...f.types, [id]: { years: f.types[id]?.years ?? null, action: f.types[id]?.action ?? 'ReviewThenDelete', ...patch } } }));
  const onSave = () => {
    // Switching deletion on asks first; switching it off or changing periods saves at once.
    if (form.deletionEnabled && !s.deletionEnabled) setConfirmOn(true);
    else save.mutate(form);
  };

  const next = overview.preview.next;
  const nothing = next.total === 0;

  return (
    <>
      <Card pad>
        <CardTitle
          action={
            <Pill tone={s.deletionEnabled ? 'amber' : 'gray'}>{s.deletionEnabled ? 'Deletion is on' : 'Deletion is off'}</Pill>
          }
        >
          Data retention
        </CardTitle>
        <p className="muted settings-intro">
          How long DAFA Quality keeps records, and what happens after that. Open or unfinished work is never removed, nor is an inspection that a CAPA still refers to. A removed inspection or CAPA leaves a short entry in the audit log (its number and dates). Nothing is removed until deletion is switched on below.
        </p>

        <section className="retention-switch" aria-labelledby="retention-switch">
          <label className="check retention-switch__check">
            <input type="checkbox" checked={form.deletionEnabled} onChange={(e) => set({ deletionEnabled: e.target.checked })} />
            <span className="stack" style={{ gap: 2 }}>
              <strong id="retention-switch">Delete records when their period has passed</strong>
              <span className="caption">
                Off by default. When on, a daily run removes what has expired: inspection types set to “Delete automatically”, CAPAs, closed customer complaints, reviewed supplier self-inspections, notifications, e-mails, invitations and old audit entries. Photos and signatures are deleted from the file store too. This cannot be undone.
              </span>
            </span>
          </label>
        </section>

        <h3 className="h3">Periods</h3>
        <div className="form-grid retention-grid">
          <Field label="Inspections (years)" hint={`After approval or closure, with defects, photos and signatures. Default ${d.inspectionYears}.`} error={errors.inspectionYears}>
            {(p) => <NumberValueInput {...p} decimals={0} value={form.inspectionYears} onNumberChange={(v) => set({ inspectionYears: v ?? 0 })} />}
          </Field>
          <Field label="CAPAs (years)" hint={`After closure, with their actions. Default ${d.capaYears}.`} error={errors.capaYears}>
            {(p) => <NumberValueInput {...p} decimals={0} value={form.capaYears} onNumberChange={(v) => set({ capaYears: v ?? 0 })} />}
          </Field>
          <Field label="Customer complaints (years)" hint={`After closure, with photos. Default ${d.complaintYears}.`} error={errors.complaintYears}>
            {(p) => <NumberValueInput {...p} decimals={0} value={form.complaintYears} onNumberChange={(v) => set({ complaintYears: v ?? 0 })} />}
          </Field>
          <Field label="Supplier self-inspections (years)" hint={`After review or cancellation; kept while an inspection uses one. Default ${d.selfInspectionYears}.`} error={errors.selfInspectionYears}>
            {(p) => <NumberValueInput {...p} decimals={0} value={form.selfInspectionYears} onNumberChange={(v) => set({ selfInspectionYears: v ?? 0 })} />}
          </Field>
          <Field label="Audit log (years)" hint={`At least as long as the records. Default ${d.auditYears}.`} error={errors.auditYears}>
            {(p) => <NumberValueInput {...p} decimals={0} value={form.auditYears} onNumberChange={(v) => set({ auditYears: v ?? 0 })} />}
          </Field>
          <Field label="Notifications (months)" hint={`In-app messages. Default ${d.notificationMonths}.`} error={errors.notificationMonths}>
            {(p) => <NumberValueInput {...p} decimals={0} value={form.notificationMonths} onNumberChange={(v) => set({ notificationMonths: v ?? 0 })} />}
          </Field>
          <Field label="Sent e-mails (days)" hint={`Copies in the outbox. Default ${d.outboxDays}.`} error={errors.outboxDays}>
            {(p) => <NumberValueInput {...p} decimals={0} value={form.outboxDays} onNumberChange={(v) => set({ outboxDays: v ?? 0 })} />}
          </Field>
          <Field label="Invitations (days)" hint={`Used, withdrawn or expired supplier invitation links. Default ${d.invitationDays}.`} error={errors.invitationDays}>
            {(p) => <NumberValueInput {...p} decimals={0} value={form.invitationDays} onNumberChange={(v) => set({ invitationDays: v ?? 0 })} />}
          </Field>
        </div>

        <h3 className="h3">Per inspection type</h3>
        {errors.types ? (
          <p className="field__error" role="alert">
            {errors.types}
          </p>
        ) : null}
        <ul className="retention-types" aria-label="Retention per inspection type">
          {overview.types.map((t: RetentionType) => {
            const rule = form.types[t.id] ?? { years: t.years, action: t.action };
            return (
              <li key={t.id} className="retention-type">
                <span className="retention-type__name">
                  <strong>{t.name}</strong>
                  {!t.isActive ? <span className="caption"> (inactive)</span> : null}
                </span>
                <Field label="Action" className="retention-type__action">
                  {(p) => <Select {...p} aria-label={`${t.name}: action`} options={ACTION_OPTIONS} value={rule.action} onChange={(e) => setType(t.id, { action: e.target.value as RetentionAction })} />}
                </Field>
                <Field label="Years" className="retention-type__years" hint={rule.years === null ? `General (${form.inspectionYears})` : undefined}>
                  {(p) => <NumberValueInput {...p} decimals={0} aria-label={`${t.name}: years`} value={rule.years} disabled={rule.action === 'Keep'} placeholder={String(form.inspectionYears)} onNumberChange={(v) => setType(t.id, { years: v })} />}
                </Field>
              </li>
            );
          })}
        </ul>

        <div className="retention-actions">
          <Button loading={save.isPending} disabled={!dirty} onClick={onSave}>
            Save
          </Button>
          {dirty ? (
            <Button variant="secondary" onClick={() => setForm(toForm(overview))}>
              Undo changes
            </Button>
          ) : null}
        </div>
      </Card>

      <Card pad>
        <CardTitle
          action={
            <Button variant="secondary" size="md" icon="refresh" loading={run.isPending} disabled={!s.deletionEnabled} onClick={() => run.mutate()}>
              Run now
            </Button>
          }
        >
          Next run
        </CardTitle>
        <p className="muted settings-intro">
          {s.deletionEnabled
            ? 'What the daily run removes when it runs next (as of now). Up to 2,000 inspections and 20,000 other records per kind and day.'
            : 'Deletion is off, so nothing is removed. Below is what the next run would remove if it were on.'}{' '}
          {overview.lastRunAt ? `Last run ${formatDateTime(overview.lastRunAt)}: ${overview.lastRunResult ?? ''}` : 'The daily run has not run yet.'}
        </p>
        {!s.deletionEnabled ? <p className="caption retention-hint">Switch deletion on above to run it.</p> : null}
        {nothing ? (
          <EmptyState compact title="Nothing has passed its retention period" text="Records are removed only after their period; nothing would be removed now." />
        ) : (
          <dl className="retention-counts">
            {KINDS.filter((k) => next[k.key] > 0).map((k) => (
              <div key={k.key} className="retention-count">
                <dt>
                  {k.label}
                  {k.hint ? <span className="caption"> ({k.hint})</span> : null}
                </dt>
                <dd>{next[k.key].toLocaleString('en')}</dd>
              </div>
            ))}
          </dl>
        )}
        {overview.preview.heldByCapa > 0 ? (
          <p className="caption">
            {overview.preview.heldByCapa === 1 ? '1 inspection is' : `${overview.preview.heldByCapa} inspections are`} past the period but kept because a CAPA refers to {overview.preview.heldByCapa === 1 ? 'it' : 'them'}.
          </p>
        ) : null}
      </Card>

      <Card pad>
        <CardTitle
          action={
            overview.preview.waitingForReview > 0 ? (
              <Button variant="secondary" size="md" icon="list" onClick={() => setReviewing(true)}>
                Review
              </Button>
            ) : undefined
          }
        >
          Waiting for review
        </CardTitle>
        <p className="muted settings-intro">
          {overview.preview.waitingForReview === 0
            ? 'No inspection of a type set to “Review, then delete” has passed its period.'
            : `${overview.preview.waitingForReview === 1 ? '1 inspection has' : `${overview.preview.waitingForReview.toLocaleString('en')} inspections have`} passed the period. They are removed only when you confirm them.`}
        </p>
      </Card>

      {confirmOn ? (
        <Modal
          title="Switch deletion on?"
          subtitle="From now on the daily run removes records whose period has passed. Removed records cannot be brought back."
          onClose={() => setConfirmOn(false)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirmOn(false)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                loading={save.isPending}
                onClick={() => {
                  setConfirmOn(false);
                  save.mutate(form);
                }}
              >
                Switch on and save
              </Button>
            </>
          }
        >
          {nothing ? (
            <p>Right now nothing has passed its period.</p>
          ) : (
            <p>
              With the saved periods, the next run would remove: <strong>{KINDS.filter((k) => next[k.key] > 0).map((k) => `${next[k.key].toLocaleString('en')} ${k.label.toLowerCase()}`).join(', ')}</strong>.
            </p>
          )}
          <p className="caption">The run and every removed inspection and CAPA are recorded in the audit log.</p>
        </Modal>
      ) : null}
      {reviewing ? <ReviewDialog enabled={s.deletionEnabled} onClose={() => setReviewing(false)} onDone={refresh} /> : null}
    </>
  );
}

function ReviewDialog({ enabled, onClose, onDone }: { enabled: boolean; onClose: () => void; onDone: () => void }) {
  const api = useApi();
  const toast = useToast();
  const review = useQuery({ queryKey: qk.admin('retention-review'), queryFn: () => api.getRetentionReview() });
  const [chosen, setChosen] = useState<Set<Id> | null>(null);
  const items = review.data?.items ?? [];
  const selected = chosen ?? new Set(items.map((i) => i.id));
  const confirm = useMutation({
    mutationFn: () => api.confirmRetentionReview([...selected]),
    onSuccess: (r) => {
      toast.show(r.message);
      onDone();
      onClose();
    },
    onError: (e) => toast.error(e),
  });
  const toggle = (id: Id) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setChosen(next);
  };
  return (
    <Modal
      wide
      title="Inspections waiting for review"
      subtitle={review.data ? `${review.data.total} past their period${review.data.total > items.length ? `; the oldest ${items.length} are listed` : ''}.` : undefined}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" icon="trash" disabled={!enabled || selected.size === 0} loading={confirm.isPending} onClick={() => confirm.mutate()}>
            {selected.size === 1 ? 'Delete 1 inspection' : `Delete ${selected.size} inspections`}
          </Button>
        </>
      }
    >
      {!enabled ? <p className="caption retention-hint">Deletion is off. Switch it on under Data retention to delete these inspections.</p> : null}
      {review.isLoading ? (
        <SkeletonRows rows={4} label="Loading" />
      ) : review.isError ? (
        <ErrorState onRetry={() => void review.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState compact title="Nothing to review" />
      ) : (
        <ul className="retention-review" aria-label="Inspections to delete">
          {items.map((i) => (
            <li key={i.id}>
              <label className="check retention-review__row">
                <input type="checkbox" checked={selected.has(i.id)} onChange={() => toggle(i.id)} />
                <span className="stack" style={{ gap: 2 }}>
                  <span>
                    <Link to={`/inspections/${i.id}`} onClick={onClose}>
                      <strong>{i.number}</strong>
                    </Link>{' '}
                    {i.itemName}
                  </span>
                  <span className="caption">
                    {[i.typeName, i.siteCode, `completed ${formatDate(i.completedAt)}`, `due ${formatDate(i.dueAt)}`].join(' · ')}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
