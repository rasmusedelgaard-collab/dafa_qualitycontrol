import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RELIEF_KINDS, type ReliefKind, type SelfInspectionRule, type SelfInspectionSettings } from '../../api/types';
import { qk, useApi, useLookups } from '../../app/context';
import { Button, Card, CardTitle, ErrorState, Field, NumberValueInput, Segmented, Select, SkeletonRows, useToast } from '../../components';
import { useText } from '../../i18n';
import { fieldErrors } from '../../lib/errors';

const KEY = qk.admin('self-inspection');

const RELIEF_LABEL: Record<ReliefKind, string> = { None: 'No relief', Reduced: 'Reduced inspection', Replace: 'Replaces the incoming inspection' };

/**
 * Admin: Settings › Self-inspection (Release 4, P15). An accepted supplier self-inspection of the
 * same order and item can reduce the incoming inspection, or replace it; per supplier and product type.
 */
export function SelfInspectionSection() {
  const api = useApi();
  const query = useQuery({ queryKey: KEY, queryFn: () => api.getSelfInspectionSettings() });
  return (
    <Card pad>
      <CardTitle>Supplier self-inspection</CardTitle>
      <p className="muted settings-intro">
        QC managers can ask a supplier to inspect a purchase order before shipment, with a published checklist, in the supplier portal. When QC accepts the self-inspection, the rule below
        decides what it does to the incoming inspection of the same order and item. A failed or rejected self-inspection never gives relief, nor does one for a supplier on tightened
        inspection. A lot sampled with relief does not count towards sampling switching. The most specific rule wins: supplier and product type, then supplier, then product type, then the
        default.
      </p>
      {query.data ? <SelfForm initial={query.data} /> : query.isError ? <ErrorState onRetry={() => void query.refetch()} /> : <SkeletonRows rows={4} label="Loading" />}
    </Card>
  );
}

function SelfForm({ initial }: { initial: SelfInspectionSettings }) {
  const api = useApi();
  const text = useText();
  const toast = useToast();
  const client = useQueryClient();
  const { suppliers, productTypes } = useLookups();
  const [s, setS] = useState<SelfInspectionSettings>({ ...initial, rules: initial.rules.map((r) => ({ ...r })) });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: (x: SelfInspectionSettings) => api.saveSelfInspectionSettings(x),
    onSuccess: (next) => {
      setErrors({});
      client.setQueryData(KEY, next);
      setS({ ...next, rules: next.rules.map((r) => ({ ...r })) });
      toast.show('Self-inspection settings saved.');
    },
    onError: (e) => {
      const f = fieldErrors(e);
      setErrors(f);
      if (Object.keys(f).length === 0) toast.error(e);
    },
  });
  const setRule = (n: number, patch: Partial<SelfInspectionRule>) => setS({ ...s, rules: s.rules.map((r, i) => (i === n ? { ...r, ...patch } : r)) });
  const reliefOptions = RELIEF_KINDS.map((k) => ({ value: k, label: RELIEF_LABEL[k] }));
  return (
    <form
      className="capa-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(s);
      }}
    >
      <Field label="Default" hint="For suppliers and product types without a rule of their own." error={errors.defaultRelief}>
        {() => <Segmented mode="radio" ariaLabel="Default relief" options={reliefOptions} value={s.defaultRelief} onChange={(v) => setS({ ...s, defaultRelief: v })} />}
      </Field>
      <Field label="Valid for (days)" hint="How long after it was accepted a self-inspection can still be used by an incoming inspection." error={errors.validDays}>
        {(p) => <NumberValueInput {...p} decimals={0} value={s.validDays} onNumberChange={(v) => setS({ ...s, validDays: v ?? 0 })} />}
      </Field>
      <fieldset className="settings-fieldset">
        <legend className="field__label">Rules</legend>
        {s.rules.length === 0 ? <p className="muted">No rules: the default applies to everyone.</p> : null}
        <ul className="self-rules">
          {s.rules.map((r, n) => (
            <li key={n} className="self-rule">
              <Field label="Supplier">
                {(p) => (
                  <Select {...p} placeholder="Any supplier" options={suppliers.map((x) => ({ value: x.id, label: `${x.name} (${x.number})` }))} value={r.supplierId ?? ''} onChange={(e) => setRule(n, { supplierId: e.target.value || null })} />
                )}
              </Field>
              <Field label="Product type">
                {(p) => (
                  <Select {...p} placeholder="Any product type" options={productTypes.map((x) => ({ value: x.id, label: `${x.code} ${text(x.name)}` }))} value={r.productTypeId ?? ''} onChange={(e) => setRule(n, { productTypeId: e.target.value || null })} />
                )}
              </Field>
              <Field label="Relief">{(p) => <Select {...p} options={reliefOptions} value={r.relief} onChange={(e) => setRule(n, { relief: e.target.value as ReliefKind })} />}</Field>
              <Button variant="ghost" size="sm" icon="trash" onClick={() => setS({ ...s, rules: s.rules.filter((_, i) => i !== n) })}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
        {errors.rules ? (
          <span className="field__error" role="alert">
            {errors.rules}
          </span>
        ) : null}
        <Button variant="secondary" size="sm" icon="plus" onClick={() => setS({ ...s, rules: [...s.rules, { supplierId: null, productTypeId: null, relief: 'Reduced' }] })}>
          Add rule
        </Button>
      </fieldset>
      <div>
        <Button type="submit" icon="check" loading={save.isPending}>
          Save
        </Button>
      </div>
    </form>
  );
}
