import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ApiError } from '../../api/api';
import { Link } from 'react-router-dom';
import type { CapaListItem, Defect, DefectInput, DefectTypeSuggestion, Disposition, Id, Inspection, Severity } from '../../api/types';
import { DISPOSITIONS, SEVERITIES } from '../../api/types';
import { useApi, useLookups, useSites } from '../../app/context';
import { Button, Card, CardTitle, Field, Modal, NumberValueInput, Pill, Segmented, Select, Textarea, useToast } from '../../components';
import { useT, useText, type MessageKey } from '../../i18n';
import { defectCost } from '../../lib/defects';
import { formatMoney } from '../../lib/format';
import { SEVERITY_TONE, useDefectLabel, type DefectTarget } from './labels';
import { PhotoStrip } from './Media';
import { formatNumber } from '../../lib/displayFormat';
import { DefectTypeSuggest } from '../ai/AiAssist';
import { recordAccepted } from '../ai/aiStatus';

type Put = (next: Inspection) => void;

/**
 * CAPAs of the inspection's defects: the CAPA raised for each defect (one per defect), and
 * whether the user may raise one (`onRaise` is left out when not).
 */
export interface DefectCapas {
  byDefect: Map<Id, CapaListItem>;
  onRaise?: (defect: Defect) => void;
}

/** The CAPA of a defect as a link, or "Raise CAPA" for those allowed. */
function DefectCapaLink({ defect, capas }: { defect: Defect; capas?: DefectCapas }) {
  const t = useT();
  const capa = capas?.byDefect.get(defect.id);
  if (capa) {
    return (
      <Link to={`/capa/${capa.id}`} className="defect-capa" aria-label={t('capa.linkLabel', { number: capa.number })}>
        <Pill small tone="blue">
          {capa.number}
        </Pill>
      </Link>
    );
  }
  if (!capas?.onRaise) return null;
  const raise = capas.onRaise;
  return (
    <button type="button" className="link-button defect-capa" onClick={() => raise(defect)}>
      {t('capa.raise')}
    </button>
  );
}

/** The defects of an inspection, with "Log defect" while they can be changed. */
export function DefectsCard({ inspection, canChange, onOpen, capas }: { inspection: Inspection; canChange: boolean; onOpen: (target: DefectTarget) => void; capas?: DefectCapas }) {
  const t = useT();
  const label = useDefectLabel();
  if (!canChange && inspection.defects.length === 0) return null;
  const total = inspection.defects.reduce((n, d) => n + d.costTotal, 0);
  return (
    <Card pad>
      <CardTitle
        action={
          canChange ? (
            <Button size="sm" variant="secondary" icon="flag" onClick={() => onOpen({})}>
              {t('defect.log')}
            </Button>
          ) : null
        }
      >
        {t('defect.title')}
      </CardTitle>
      {inspection.defects.length === 0 ? (
        <p className="muted">{t('defect.none')}</p>
      ) : (
        <ul className="defect-rows">
          {inspection.defects.map((d) => (
            <li key={d.id} className="defect-rows__item">
              <button type="button" className="defect-row" onClick={() => onOpen({ defect: d })}>
                <span className="defect-row__main">
                  <Pill small tone={SEVERITY_TONE[d.severity]}>
                    {t(`severity.${d.severity}` as MessageKey)}
                  </Pill>
                  <strong>{label(d)}</strong>
                </span>
                <span className="defect-row__meta">
                  {formatNumber(d.quantity, 2)} · {t(`disposition.${d.disposition}` as MessageKey)}
                  {d.costTotal > 0 ? ` · ${formatMoney(d.costTotal, d.currency)}` : ''}
                </span>
              </button>
              <DefectCapaLink defect={d} capas={capas} />
            </li>
          ))}
        </ul>
      )}
      {total > 0 ? (
        <p className="caption defect-total">
          {t('defect.cost')}: <strong>{formatMoney(total, inspection.currency)}</strong>
        </p>
      ) : null}
    </Card>
  );
}

/** Log or change one defect: type, severity, quantity, disposition, cost and photos. */
export function DefectDialog({ inspection, target, canChange, onDone, onClose, capas }: { inspection: Inspection; target: DefectTarget; canChange: boolean; onDone: Put; onClose: () => void; capas?: DefectCapas }) {
  const api = useApi();
  const t = useT();
  const text = useText();
  const toast = useToast();
  const { defectCategories, fxRates } = useLookups();
  const sites = useSites();
  const d = target.defect;
  const item = inspection.content.sections.flatMap((s) => s.items).find((x) => x.id === (d?.itemId ?? target.itemId));
  const [typeId, setTypeId] = useState(d?.defectTypeId ?? '');
  const typeEn = defectCategories.flatMap((c) => c.types).find((x) => x.id === d?.defectTypeId)?.name.en;
  const [description, setDescription] = useState(d && d.description !== typeEn ? d.description : '');
  const [severity, setSeverity] = useState<Severity>(d?.severity ?? item?.severity ?? 'Major');
  const [quantity, setQuantity] = useState<number | null>(d?.quantity ?? 1);
  const [disposition, setDisposition] = useState<Disposition>(d?.disposition ?? 'Hold');
  const [hours, setHours] = useState<number | null>(d?.hours ?? null);
  const [mq, setMq] = useState<number | null>(d?.materialQuantity ?? null);
  const [mp, setMp] = useState<number | null>(d?.materialUnitPrice ?? null);
  const [ma, setMa] = useState<number | null>(d?.materialAmount ?? null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [current, setCurrent] = useState<Inspection>(inspection);
  const linked = d ? capas?.byDefect.get(d.id) : undefined;
  /** Release 4, batch I: the AI suggestion the user picked, recorded in the audit log once saved. */
  const [picked, setPicked] = useState<DefectTypeSuggestion | null>(null);

  const types = defectCategories.filter((c) => c.isActive).flatMap((c) => c.types.filter((x) => x.isActive || x.id === typeId).map((x) => ({ value: x.id, label: `${text(c.name)} › ${text(x.name)}`, type: x })));
  const rate = d?.hourlyRate ?? sites.find((s) => s.id === inspection.siteId)?.hourlyRate ?? 0;
  const currency = d?.currency ?? inspection.currency;
  const cost = defectCost(hours, rate, mq, mp, ma);
  const fx = currency === 'DKK' ? 1 : (fxRates.find((r) => r.currency === currency)?.rateToDkk ?? 0);

  const input = (): DefectInput => ({
    defectTypeId: typeId || null,
    itemId: item?.id ?? null,
    description: description.trim() || null,
    severity,
    quantity,
    disposition,
    hours,
    materialQuantity: mq,
    materialUnitPrice: mp,
    materialAmount: ma,
  });
  const onError = (e: unknown) => {
    if (e instanceof ApiError && e.status === 400 && e.problem.errors) {
      setErrors(Object.fromEntries(Object.entries(e.problem.errors).map(([k, v]) => [k, (Array.isArray(v) ? v[0] : v) ?? ''])));
    }
    toast.error(e);
  };
  const save = useMutation({
    mutationFn: () => (d ? api.updateDefect(inspection.id, d.id, input()) : api.addDefect(inspection.id, input())),
    onSuccess: (next) => {
      if (picked && picked.defectTypeId === typeId) {
        recordAccepted(api, { kind: 'defectType', entityType: 'Inspection', entityId: inspection.id, text: `${picked.code} ${picked.name} (${severity})`, edited: severity !== picked.severity });
      }
      onDone(next);
      onClose();
    },
    onError,
  });
  const remove = useMutation({ mutationFn: () => api.deleteDefect(inspection.id, d!.id), onSuccess: (next) => (onDone(next), onClose()), onError });

  return (
    <Modal
      wide
      title={d ? t('defect.edit') : t('defect.log')}
      subtitle={item ? text(item.text) : undefined}
      onClose={onClose}
      onSubmit={canChange ? () => save.mutate() : undefined}
      footer={
        canChange ? (
          <>
            {d ? (
              <Button variant="danger" icon="trash" loading={remove.isPending} onClick={() => remove.mutate()}>
                {t('defect.delete')}
              </Button>
            ) : null}
            <Button variant="secondary" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" icon="check" loading={save.isPending}>
              {t('common.save')}
            </Button>
          </>
        ) : (
          <Button variant="secondary" onClick={onClose}>
            {t('common.close')}
          </Button>
        )
      }
    >
      <fieldset className="defect-form" disabled={!canChange}>
        <Field label={t('defect.type')} error={errors.defectTypeId}>
          {(p) => (
            <Select
              {...p}
              placeholder={t('defect.typeOther')}
              options={types}
              value={typeId}
              onChange={(e) => {
                setTypeId(e.target.value);
                const chosen = types.find((x) => x.value === e.target.value)?.type;
                if (chosen) setSeverity(chosen.defaultSeverity);
              }}
            />
          )}
        </Field>
        <Field label={t('defect.description')} optional={!!typeId} error={errors.description}>
          {(p) => <Textarea {...p} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />}
        </Field>
        {canChange ? (
          <DefectTypeSuggest
            inspectionId={inspection.id}
            itemId={item?.id ?? null}
            text={description}
            chosenId={typeId}
            onPick={(s) => {
              setTypeId(s.defectTypeId);
              setSeverity(s.severity);
              setPicked(s);
            }}
          />
        ) : null}
        <div className="field">
          <span className="field__label">{t('defect.severity')}</span>
          <Segmented<Severity> mode="radio" ariaLabel={t('defect.severity')} options={SEVERITIES.map((s) => ({ value: s, label: t(`severity.${s}`) }))} value={severity} onChange={setSeverity} />
        </div>
        <div className="form-row">
          <Field label={t('defect.quantity')} error={errors.quantity}>
            {(p) => <NumberValueInput {...p} decimals={2} value={quantity} onNumberChange={setQuantity} />}
          </Field>
          <Field label={t('defect.disposition')} error={errors.disposition}>
            {(p) => <Select {...p} options={DISPOSITIONS.map((x) => ({ value: x, label: t(`disposition.${x}`) }))} value={disposition} onChange={(e) => setDisposition(e.target.value as Disposition)} />}
          </Field>
        </div>
        <h3 className="h3">{t('defect.cost')}</h3>
        <Field label={t('defect.hours')} optional hint={t('defect.hoursHelp', { rate: formatMoney(rate, currency) })} error={errors.hours}>
          {(p) => <NumberValueInput {...p} decimals={2} value={hours} onNumberChange={setHours} />}
        </Field>
        <div className="form-row form-row--3">
          <Field label={t('defect.materialQty')} optional error={errors.materialQuantity}>
            {(p) => <NumberValueInput {...p} decimals={2} value={mq} onNumberChange={setMq} />}
          </Field>
          <Field label={`${t('defect.unitPrice')} (${currency})`} optional error={errors.materialUnitPrice}>
            {(p) => <NumberValueInput {...p} decimals={2} value={mp} onNumberChange={setMp} />}
          </Field>
          <Field label={`${t('defect.materialAmount')} (${currency})`} optional error={errors.materialAmount}>
            {(p) => <NumberValueInput {...p} decimals={2} value={ma} onNumberChange={setMa} />}
          </Field>
        </div>
        <p className="caption">{t('defect.materialHelp')}</p>
        <p className="defect-cost">
          {t('defect.total')}: <strong>{formatMoney(cost, currency)}</strong>
          {currency !== 'DKK' && fx > 0 ? <span className="muted"> · {formatMoney(Math.round(cost * fx), 'DKK')}</span> : null}
        </p>
      </fieldset>
      <div className="field">
        <span className="field__label">{t('defect.photos')}</span>
        {d ? (
          <PhotoStrip inspection={current} photos={current.photos.filter((p) => p.defectId === d.id)} itemId={item?.id ?? null} defectId={d.id} editable={canChange} onChange={(next) => (setCurrent(next), onDone(next))} />
        ) : (
          <p className="caption">{t('defect.photosLater')}</p>
        )}
      </div>
      {linked ? (
        <div className="field">
          <span className="field__label">{t('nav.capa')}</span>
          <p className="defect-capa-line">
            <Link to={`/capa/${linked.id}`} className="link-btn">
              {linked.number}
            </Link>{' '}
            <span className="muted">{linked.title}</span>
          </p>
        </div>
      ) : d && capas?.onRaise ? (
        <div className="field">
          <span className="field__label">{t('nav.capa')}</span>
          <div>
            <Button size="sm" variant="secondary" icon="wrench" onClick={() => capas.onRaise!(d)}>
              {t('capa.raise')}
            </Button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
