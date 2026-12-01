// Release 4 (P05): Settings › Product types › Specifications. Admin screen (English).
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { qk, useApi, useLookups, useMe } from '../../app/context';
import { Button, Card, CardTitle, EmptyState, Field, NumberValueInput, Pill, Select, SkeletonRows, TextInput, useToast } from '../../components';
import type { Id, ProductSpecifications, SpecCharacteristic } from '../../api/types';
import { fieldErrors, isConflict } from '../../lib/errors';
import { formatDateTime } from '../../lib/dates';
import { useUnsavedChanges } from '../../lib/appUpdate';
import { formatNumber } from '../../lib/displayFormat';

const blank = (): SpecCharacteristic => ({ key: '', name: '', nominal: null, lower: null, upper: null, unit: 'mm', criticalToQuality: false, drawingRef: null });

/**
 * The characteristics of a product type: name, nominal, limits, unit, critical to quality and a
 * drawing reference. A checklist measurement bound to a characteristic's key takes these limits
 * when an inspection of an item of this product type starts.
 */
export function SpecificationsCard() {
  const { productTypes } = useLookups();
  const [typeId, setTypeId] = useState<Id>(productTypes.find((p) => p.isActive)?.id ?? productTypes[0]?.id ?? '');
  return (
    <Card pad className="spec-card">
      <CardTitle>Specifications</CardTitle>
      <p className="muted settings-intro">
        Limits per product type, not per item. In the checklist editor, bind a measurement to a characteristic key (such as WIDTH); when an inspection starts, the measurement takes its limits from the product type of the inspected item and keeps a copy, so later changes do not alter inspections already started. Without a matching characteristic the checklist&apos;s own limits apply.
      </p>
      <Field label="Product type">
        {(p) => <Select {...p} value={typeId} onChange={(e) => setTypeId(e.target.value)} options={productTypes.map((x) => ({ value: x.id, label: `${x.code} – ${x.name.en}${x.isActive ? '' : ' (inactive)'}` }))} />}
      </Field>
      {typeId ? <SpecEditor key={typeId} productTypeId={typeId} /> : <EmptyState compact title="No product types" />}
    </Card>
  );
}

function SpecEditor({ productTypeId }: { productTypeId: Id }) {
  const api = useApi();
  const me = useMe();
  const toast = useToast();
  const client = useQueryClient();
  const key = qk.admin('specifications', productTypeId);
  const query = useQuery({ queryKey: key, queryFn: () => api.getSpecifications(productTypeId) });
  const [rows, setRows] = useState<SpecCharacteristic[] | null>(null);
  useUnsavedChanges(rows !== null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const isAdmin = me.roles.includes('Admin');
  const save = useMutation({
    mutationFn: (v: { revision: number; characteristics: SpecCharacteristic[] }) => api.saveSpecifications(productTypeId, v),
    onSuccess: (next: ProductSpecifications) => {
      client.setQueryData(key, next);
      void client.invalidateQueries({ queryKey: qk.admin('spec-keys') });
      setRows(null);
      setErrors({});
      toast.show(`Specification saved as revision ${next.revision}.`);
    },
    onError: (e) => {
      if (isConflict(e)) {
        toast.error(e);
        setRows(null);
        void query.refetch();
        return;
      }
      const f = fieldErrors(e);
      setErrors(f);
      if (Object.keys(f).length === 0) toast.error(e);
    },
  });
  if (query.isLoading) return <SkeletonRows rows={3} label="Loading" />;
  if (!query.data) return null;
  const spec = query.data;
  const list = rows ?? spec.characteristics;
  const dirty = rows !== null;
  const edit = (n: number, patch: Partial<SpecCharacteristic>) => setRows(list.map((r, i) => (i === n ? { ...r, ...patch } : r)));
  const err = (n: number, f: string) => errors[`characteristics.${n}.${f}`];
  return (
    <div className="spec-editor">
      <p className="caption">
        {spec.revision === 0 ? 'No specification saved yet.' : `Revision ${spec.revision}${spec.updatedAt ? ` · saved ${formatDateTime(spec.updatedAt)}` : ''}${spec.updatedByName ? ` by ${spec.updatedByName}` : ''}`}
      </p>
      {list.length === 0 ? <EmptyState compact title="No characteristics" /> : null}
      <ol className="spec-rows">
        {list.map((r, n) => (
          <li key={n} className="spec-row">
            <div className="spec-row__head">
              <strong>{r.key || 'New characteristic'}</strong>
              {r.criticalToQuality ? (
                <Pill small tone="red">
                  CTQ
                </Pill>
              ) : null}
              {r.lower !== null || r.upper !== null ? (
                <span className="caption">
                  {r.lower !== null ? formatNumber(r.lower, 4) : '–'} – {r.upper !== null ? formatNumber(r.upper, 4) : '–'} {r.unit ?? ''}
                </span>
              ) : null}
              {isAdmin ? (
                <Button variant="ghost" size="sm" icon="trash" type="button" onClick={() => setRows(list.filter((_, i) => i !== n))}>
                  Remove
                </Button>
              ) : null}
            </div>
            <div className="spec-row__grid">
              <Field label="Key" error={err(n, 'key')}>
                {(p) => <TextInput {...p} value={r.key} disabled={!isAdmin} maxLength={32} onChange={(e) => edit(n, { key: e.target.value.toUpperCase() })} />}
              </Field>
              <Field label="Name" error={err(n, 'name')}>
                {(p) => <TextInput {...p} value={r.name} disabled={!isAdmin} onChange={(e) => edit(n, { name: e.target.value })} />}
              </Field>
              <Field label="Nominal" optional>
                {(p) => <NumberValueInput {...p} decimals={4} value={r.nominal} disabled={!isAdmin} onNumberChange={(v) => edit(n, { nominal: v })} />}
              </Field>
              <Field label="Lower limit" error={err(n, 'lower')}>
                {(p) => <NumberValueInput {...p} decimals={4} value={r.lower} disabled={!isAdmin} onNumberChange={(v) => edit(n, { lower: v })} />}
              </Field>
              <Field label="Upper limit" error={err(n, 'upper')}>
                {(p) => <NumberValueInput {...p} decimals={4} value={r.upper} disabled={!isAdmin} onNumberChange={(v) => edit(n, { upper: v })} />}
              </Field>
              <Field label="Unit" optional error={err(n, 'unit')}>
                {(p) => <TextInput {...p} value={r.unit ?? ''} disabled={!isAdmin} maxLength={16} onChange={(e) => edit(n, { unit: e.target.value || null })} />}
              </Field>
              <Field label="Drawing reference" optional error={err(n, 'drawingRef')}>
                {(p) => <TextInput {...p} value={r.drawingRef ?? ''} disabled={!isAdmin} maxLength={100} onChange={(e) => edit(n, { drawingRef: e.target.value || null })} />}
              </Field>
              <label className="check spec-row__ctq">
                <input type="checkbox" checked={r.criticalToQuality} disabled={!isAdmin} onChange={(e) => edit(n, { criticalToQuality: e.target.checked })} />
                Critical to quality (a failed measurement counts as critical)
              </label>
            </div>
          </li>
        ))}
      </ol>
      {errors.characteristics ? <p className="field__error">{errors.characteristics}</p> : null}
      {isAdmin ? (
        <div className="settings-actions">
          <Button variant="secondary" icon="plus" type="button" onClick={() => setRows([...list, blank()])}>
            Add characteristic
          </Button>
          {dirty ? (
            <Button variant="ghost" type="button" onClick={() => (setRows(null), setErrors({}))}>
              Discard changes
            </Button>
          ) : null}
          <Button type="button" disabled={!dirty} loading={save.isPending} onClick={() => save.mutate({ revision: spec.revision, characteristics: list })}>
            Save as revision {spec.revision + 1}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
