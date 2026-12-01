import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import type { Defect, Inspection, LinkedRecord } from '../../api/types';
import { permissions, qk, useApi, useMe } from '../../app/context';
import { Button, Card, CardTitle, Field, Modal, Pill, Textarea, useToast } from '../../components';
import { useT, type MessageKey } from '../../i18n';
import { formatDate } from '../../lib/dates';
import { formatNumber } from '../../lib/displayFormat';
import { ApprovalSteps } from '../flow/Concessions';
import { NewConcessionDialog, NewNcrDialog, type FlowSource } from '../flow/FlowDialogs';
import { CONCESSION_STATUS_TONE, NCR_STATUS_TONE, SEVERITY_LEVEL_TONE } from '../flow/labels';
import { RESULT_TONE, STATUS_TONE, useDefectLabel } from './labels';
import { NewComplaintDialog } from '../records/ComplaintDialogs';
import { COMPLAINT_TONE } from '../records/labels';
import type { ComplaintStatus, ReliefKind } from '../../api/types';
import type { ConcessionStatus, NcrStatus } from '../../api/types';
import type { Tone } from '../../lib/format';

/** The switching state the sample was drawn under (Release 4, P06), next to the status pills. */
export function SeverityPill({ inspection: i }: { inspection: Inspection }) {
  const t = useT();
  if (!i.samplingSeverity) return null;
  return (
    <Pill tone={SEVERITY_LEVEL_TONE[i.samplingSeverity]}>
      {t(`aql.severity.${i.samplingSeverity}` as MessageKey)}
    </Pill>
  );
}

/** Banners above the checklist: discontinued supplier inspection, and the second approval waiting. */
export function FlowBanners({ inspection: i }: { inspection: Inspection }) {
  const t = useT();
  const first = (i.approvals ?? []).filter((a) => a.level === 1 && a.decision === 'Approved').at(-1);
  return (
    <>
      {i.samplingDiscontinued ? (
        <Card pad tone="tint" className="run-banner run-banner--red">
          <CardTitle>{t('aql.discontinued')}</CardTitle>
          <p>{t('aql.discontinuedText')}</p>
        </Card>
      ) : null}
      {i.status === 'SecondApproval' ? (
        <Card pad tone="tint" className="run-banner run-banner--amber">
          <CardTitle>{t('status.SecondApproval')}</CardTitle>
          <p>
            {t('approval2.waitingText', {
              reasons: (i.secondApprovalReasons ?? []).map((r) => t(`approval2.reason.${r}` as MessageKey)).join(', '),
              name: first?.userName ?? '',
              result: t(`result.${i.result}` as MessageKey),
            })}
          </p>
          {i.can.canSecondApprove ? <p className="caption">{t('approval2.yourTurn')}</p> : null}
        </Card>
      ) : null}
    </>
  );
}

/** Both approvals (first and second), once there is one. */
export function ApprovalsCard({ inspection: i }: { inspection: Inspection }) {
  const t = useT();
  const rows = i.approvals ?? [];
  if (rows.length === 0 || (!rows.some((a) => a.level === 2) && i.status !== 'SecondApproval')) return null;
  return (
    <Card pad>
      <CardTitle>{t('approval2.title')}</CardTitle>
      <ApprovalSteps approvals={rows} />
    </Card>
  );
}

function RecordLinks({ rows, base, tone, label }: { rows: LinkedRecord[]; base: string; tone: (s: string) => Tone; label: (s: string) => string }) {
  return (
    <ul className="flow-links">
      {rows.map((r) => (
        <li key={r.id}>
          <Link to={`${base}/${r.id}`}>{r.number}</Link>
          <Pill small tone={tone(r.status)}>
            {label(r.status)}
          </Pill>
        </li>
      ))}
    </ul>
  );
}

/**
 * Follow-up of an inspection (Release 4): its original or re-inspections (P01), NCRs for material
 * on hold (P14) and concessions (P22), with the actions that start them.
 */
export function FollowUpCard({ inspection: i, onReinspected }: { inspection: Inspection; onReinspected?: (next: Inspection) => void }) {
  const api = useApi();
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const client = useQueryClient();
  const perms = permissions(useMe());
  const defectLabel = useDefectLabel();
  const [ncrFrom, setNcrFrom] = useState<FlowSource | null>(null);
  const [concessionFrom, setConcessionFrom] = useState<FlowSource | null>(null);
  const [complaining, setComplaining] = useState(false);
  const reinspect = useMutation({
    mutationFn: () => api.reinspect(i.id),
    onSuccess: (next) => {
      void client.invalidateQueries({ queryKey: qk.inspections() });
      onReinspected?.(next);
      toast.show(t('reinspect.started', { number: next.number }));
      navigate(`/inspections/${next.id}`);
    },
    onError: (e) => toast.error(e),
  });
  const ncrs = i.ncrs ?? [];
  const concessions = i.concessions ?? [];
  const reinspections = i.reinspections ?? [];
  const completed = i.status === 'Approved' || i.status === 'Closed';
  // Defects with material on hold and no NCR yet: each can raise one.
  const held = completed ? i.defects.filter((d) => d.disposition === 'Hold' && !ncrs.some((n) => n.defectId === d.id)) : [];
  // Not while one is open, nor once the latest one passed.
  const latest = reinspections.at(-1);
  const canReinspect = !!i.can.canReinspect && !reinspections.some((r) => r.status !== 'Approved' && r.status !== 'Closed') && !(latest && (latest.result === 'Pass' || latest.result === 'ConditionalPass'));
  const canConcession = perms.canRaiseNcr && completed && (i.result === 'Fail' || i.defects.length > 0);
  // Release 4, batch H: customer complaints about the lot, and the supplier's self-inspection it used.
  const complaints = i.complaints ?? [];
  const canComplain = perms.canLogComplaint && completed;
  const self = i.selfInspection ?? null;
  const nothing = !i.original && reinspections.length === 0 && ncrs.length === 0 && concessions.length === 0 && held.length === 0 && !canReinspect && !canConcession && complaints.length === 0 && !canComplain && !self;
  if (nothing) return null;
  const source = (d?: Defect): FlowSource => ({
    inspectionId: i.id,
    defectId: d?.id,
    siteId: i.siteId,
    label: d ? `${i.number} · ${defectLabel(d)}` : i.number,
    quantity: d?.quantity ?? i.lotSize,
    unit: 'pcs',
  });
  return (
    <Card pad>
      <CardTitle
        action={
          canReinspect ? (
            <Button size="sm" variant="secondary" icon="refresh" loading={reinspect.isPending} onClick={() => reinspect.mutate()}>
              {t('reinspect.start')}
            </Button>
          ) : null
        }
      >
        {t('flow.followUp')}
      </CardTitle>
      {i.original ? (
        <p className="secondary">
          {t('reinspect.originalLabel')}{' '}
          <Link to={`/inspections/${i.original.id}`}>{i.original.number}</Link>{' '}
          {i.original.result !== 'None' ? (
            <Pill small tone={RESULT_TONE[i.original.result]}>
              {t(`result.${i.original.result}` as MessageKey)}
            </Pill>
          ) : null}
          <span className="caption"> · {formatDate(i.original.approvedAt ?? i.original.createdAt)}</span>
        </p>
      ) : null}
      {reinspections.length > 0 ? (
        <>
          <h3 className="h3">{t('reinspect.title')}</h3>
          <ul className="flow-links">
            {reinspections.map((r) => (
              <li key={r.id}>
                <Link to={`/inspections/${r.id}`}>{r.number}</Link>
                <Pill small tone={STATUS_TONE[r.status]}>
                  {t(`status.${r.status}` as MessageKey)}
                </Pill>
                {r.result !== 'None' ? (
                  <Pill small tone={RESULT_TONE[r.result]}>
                    {t(`result.${r.result}` as MessageKey)}
                  </Pill>
                ) : null}
                <span className="caption">{formatDate(r.approvedAt ?? r.createdAt)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : canReinspect ? (
        <p className="caption">{t('reinspect.hint')}</p>
      ) : null}
      {ncrs.length > 0 || held.length > 0 ? (
        <>
          <h3 className="h3">{t('nav.ncr')}</h3>
          {ncrs.length > 0 ? <RecordLinks rows={ncrs} base="/ncr" tone={(s) => NCR_STATUS_TONE[s as NcrStatus]} label={(s) => t(`ncr.status.${s}` as MessageKey)} /> : null}
          {perms.canRaiseNcr && held.length > 0 ? (
            <ul className="flow-links">
              {held.map((d) => (
                <li key={d.id}>
                  <span>
                    {defectLabel(d)} <span className="caption">({formatNumber(d.quantity, 2)})</span>
                  </span>
                  <Pill small tone="amber">
                    {t('disposition.Hold')}
                  </Pill>
                  <Button size="sm" variant="secondary" icon="alert" onClick={() => setNcrFrom(source(d))}>
                    {t('ncr.raise')}
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
      {concessions.length > 0 || canConcession ? (
        <>
          <h3 className="h3 flow-subhead">
            {t('nav.concessions')}
            {canConcession ? (
              <Button size="sm" variant="ghost" icon="plus" onClick={() => setConcessionFrom(source())}>
                {t('concession.request')}
              </Button>
            ) : null}
          </h3>
          {concessions.length > 0 ? (
            <RecordLinks rows={concessions} base="/concessions" tone={(s) => CONCESSION_STATUS_TONE[s as ConcessionStatus]} label={(s) => t(`concession.status.${s}` as MessageKey)} />
          ) : (
            <p className="caption">{t('concession.hint')}</p>
          )}
        </>
      ) : null}
      {self ? (
        <>
          <h3 className="h3">{t('self.onInspection')}</h3>
          <p className="secondary">
            {t('self.onInspectionText', { number: self.number, relief: t(`self.relief.${self.status as ReliefKind}` as MessageKey) })}{' '}
            <Link to={`/self-inspections/${self.id}`}>{self.number}</Link>
          </p>
        </>
      ) : null}
      {complaints.length > 0 || canComplain ? (
        <>
          <h3 className="h3 flow-subhead">
            {t('complaint.onInspection')}
            {canComplain ? (
              <Button size="sm" variant="ghost" icon="plus" onClick={() => setComplaining(true)}>
                {t('complaint.new')}
              </Button>
            ) : null}
          </h3>
          {complaints.length > 0 ? (
            <RecordLinks rows={complaints} base="/complaints" tone={(s) => COMPLAINT_TONE[s as ComplaintStatus]} label={(s) => t(`complaint.status.${s}` as MessageKey)} />
          ) : (
            <p className="caption">{t('complaint.fromInspection')}</p>
          )}
        </>
      ) : null}
      {complaining ? (
        <NewComplaintDialog
          source={{ inspectionId: i.id, siteId: i.siteId, label: `${i.number} · ${[i.itemNo, i.itemName].filter(Boolean).join(' ')}`, customerName: i.customerName, orderNo: i.orderNo, itemNo: i.itemNo, itemName: i.itemName }}
          onClose={() => setComplaining(false)}
        />
      ) : null}
      {ncrFrom ? <NewNcrDialog source={ncrFrom} onClose={() => setNcrFrom(null)} /> : null}
      {concessionFrom ? <NewConcessionDialog source={concessionFrom} onClose={() => setConcessionFrom(null)} /> : null}
    </Card>
  );
}

/**
 * The second approval confirms the first approver's result; to change it, send the inspection back.
 * Round 5: the comment comes first and has the focus, so on a phone it is right above the keyboard
 * with the buttons pinned under it (the Modal is a bottom sheet there).
 */
export function SecondApproveDialog({ inspection, onDone, onError, onClose }: { inspection: Inspection; onDone: (x: Inspection) => void; onError: (e: unknown) => void; onClose: () => void }) {
  const api = useApi();
  const t = useT();
  const [comment, setComment] = useState('');
  const approve = useMutation({ mutationFn: () => api.approveInspection(inspection.id, { version: inspection.version, result: null, comment: comment.trim() || null }), onSuccess: onDone, onError });
  return (
    <Modal
      title={t('approval2.give')}
      onClose={onClose}
      onSubmit={() => approve.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" icon="check" loading={approve.isPending}>
            {t('approval2.give')}
          </Button>
        </>
      }
    >
      <Field label={t('inspect.comment')} optional>
        {(p) => <Textarea {...p} rows={3} data-autofocus value={comment} onChange={(e) => setComment(e.target.value)} />}
      </Field>
      <p className="caption">
        {t('approval2.confirms', { result: t(`result.${inspection.result}` as MessageKey) })} {t('approval2.returnHint')}
      </p>
    </Modal>
  );
}
