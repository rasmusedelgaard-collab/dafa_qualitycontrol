import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import type { AqlSeverity, SwitchEvent, SwitchState } from '../../api/types';
import { qk, useApi, useLookups } from '../../app/context';
import { Button, Card, CardTitle, EmptyState, ErrorState, Field, Modal, Pill, Segmented, SkeletonRows, Textarea, useToast } from '../../components';
import { useT, useText, type MessageKey, type Translate } from '../../i18n';
import { formatDate, formatDateTime } from '../../lib/dates';
import { fieldErrors, isConflict } from '../../lib/errors';
import { SEVERITY_LEVEL_TONE } from '../flow/labels';

const SEVERITIES: AqlSeverity[] = ['Normal', 'Tightened', 'Reduced'];
const EVENTS_SHOWN = 12;

/** One history line in the user's language (the API's English text is the fallback). */
function eventText(e: SwitchEvent, t: Translate): string {
  const sev = (s: AqlSeverity) => t(`aql.severity.${s}` as MessageKey);
  if (e.kind === 'Lot') return t(e.accepted ? 'aql.event.accepted' : 'aql.event.rejected', { number: e.inspectionNumber ?? '' });
  if (e.kind === 'Switch') return t('aql.event.switch', { from: sev(e.severityBefore), to: sev(e.severityAfter) });
  if (e.kind === 'Override') return t('aql.event.override', { from: sev(e.severityBefore), to: sev(e.severityAfter), name: e.userName ?? '' });
  return e.text;
}

/**
 * The supplier's AQL switching states (Release 4, P06): per product type and inspection type, the
 * severity in use (normal, tightened, reduced), the counters behind it and the history. Admins can
 * set a state by hand with a reason (audited).
 */
export function SupplierSamplingCard({ supplierId }: { supplierId: string }) {
  const api = useApi();
  const t = useT();
  const text = useText();
  const { inspectionTypes, productTypes } = useLookups();
  const query = useQuery({ queryKey: qk.sampling(supplierId), queryFn: () => api.getSupplierSampling(supplierId) });
  const [override, setOverride] = useState<SwitchState | null>(null);
  const [all, setAll] = useState(false);
  const typeName = (id: string) => text(inspectionTypes.find((x) => x.id === id)?.name) || '–';
  const productName = (s: SwitchState) => (s.productTypeId ? text(productTypes.find((x) => x.id === s.productTypeId)?.name) || s.productTypeCode : t('aql.allProducts'));
  const data = query.data;
  const events = data ? (all ? data.events : data.events.slice(0, EVENTS_SHOWN)) : [];
  return (
    <Card pad className="dash-card">
      <CardTitle id="sup-sampling">{t('aql.title')}</CardTitle>
      <p className="caption">{t('aql.intro')}</p>
      {query.isLoading ? (
        <SkeletonRows rows={2} label={t('common.loading')} />
      ) : query.isError || !data ? (
        <ErrorState onRetry={() => void query.refetch()} />
      ) : data.states.length === 0 ? (
        <EmptyState compact title={t('aql.none')} />
      ) : (
        <>
          <ul className="flow-sampling" aria-label={t('aql.title')}>
            {data.states.map((s) => (
              <li key={s.id}>
                <span className="flow-sampling__head">
                  <strong>{productName(s)}</strong>
                  <span className="pill-row">
                    <Pill small tone={SEVERITY_LEVEL_TONE[s.severity]}>
                      {t(`aql.severity.${s.severity}` as MessageKey)}
                    </Pill>
                    {s.discontinued ? (
                      <Pill small tone="red">
                        {t('aql.discontinuedShort')}
                      </Pill>
                    ) : null}
                  </span>
                </span>
                <span className="caption">{typeName(s.inspectionTypeId)}</span>
                <span className="secondary">
                  {s.severity === 'Tightened'
                    ? t('aql.tightenedCounts', { accepted: s.tightenedAccepted, rejected: s.tightenedRejected })
                    : t('aql.normalCounts', { score: s.switchingScore, lots: s.recentLots || '–' })}
                </span>
                <span className="caption">{t('aql.lots', { n: s.lotCount, date: s.lastLotAt ? formatDate(s.lastLotAt) : '–' })}</span>
                {data.canOverride ? (
                  <Button size="sm" variant="ghost" icon="sliders" onClick={() => setOverride(s)}>
                    {t('aql.override')}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
          {data.events.length > 0 ? (
            <>
              <h3 className="h3">{t('aql.history')}</h3>
              <ul className="capa-history">
                {events.map((e) => (
                  <li key={e.id}>
                    <span className="caption">{formatDateTime(e.at)}</span>
                    <span>
                      {e.inspectionId && e.kind === 'Lot' ? <Link to={`/inspections/${e.inspectionId}`}>{eventText(e, t)}</Link> : eventText(e, t)}
                      {e.kind === 'Override' && e.text ? <span className="caption"> · {e.text}</span> : null}
                    </span>
                  </li>
                ))}
              </ul>
              {data.events.length > EVENTS_SHOWN && !all ? (
                <button type="button" className="link-btn" onClick={() => setAll(true)}>
                  {t('home.showAll', { n: data.events.length })}
                </button>
              ) : null}
            </>
          ) : null}
        </>
      )}
      {override ? <OverrideDialog supplierId={supplierId} state={override} onClose={() => setOverride(null)} /> : null}
    </Card>
  );
}

function OverrideDialog({ supplierId, state, onClose }: { supplierId: string; state: SwitchState; onClose: () => void }) {
  const api = useApi();
  const t = useT();
  const toast = useToast();
  const client = useQueryClient();
  const [severity, setSeverity] = useState<AqlSeverity>(state.severity);
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => api.overrideSampling(state.id, { version: state.version, severity, reason: reason.trim() }),
    onSuccess: (next) => {
      client.setQueryData(qk.sampling(supplierId), next);
      toast.show(t('aql.overridden'));
      onClose();
    },
    onError: (e) => {
      if (isConflict(e)) {
        void client.invalidateQueries({ queryKey: qk.sampling(supplierId) });
        toast.show(t('ncr.stale'));
        onClose();
        return;
      }
      const f = fieldErrors(e);
      setErrors(f);
      if (Object.keys(f).length === 0) toast.error(e);
    },
  });
  return (
    <Modal
      title={t('aql.override')}
      onClose={onClose}
      onSubmit={() => save.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" disabled={!reason.trim()} loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="field">
        <span className="field__label">{t('aql.severityLabel')}</span>
        <Segmented<AqlSeverity> mode="radio" block ariaLabel={t('aql.severityLabel')} options={SEVERITIES.map((s) => ({ value: s, label: t(`aql.severity.${s}` as MessageKey) }))} value={severity} onChange={setSeverity} />
      </div>
      <p className="caption">{t('aql.overrideHelp')}</p>
      <Field label={t('aql.reason')} error={errors.reason}>
        {(p) => <Textarea {...p} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />}
      </Field>
    </Modal>
  );
}
