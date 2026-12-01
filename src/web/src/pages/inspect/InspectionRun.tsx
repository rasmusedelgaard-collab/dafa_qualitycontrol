import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { LANGUAGES, type Answer, type Defect, type AnswerInput, type Inspection, type InspectionResult, type LanguageCode, type TemplateItem } from '../../api/types';
import { permissions, qk, useApi, useMe } from '../../app/context';
import { Button, Card, CardTitle, ErrorState, Field, Icon, Modal, NumberValueInput, PageTopBar, Pill, Segmented, Select, SkeletonRows, Textarea, useToast } from '../../components';
import { range, stepOf } from '../../lib/checklist';
import { ChoiceChips, ColourSlider, CounterInput, DateAnswer, ScaleButtons, StarRating, TimeAnswer } from './AnswerInputs';
import { useI18n, useT, useText, type MessageKey } from '../../i18n';
import { saveBlob } from '../../lib/format';
import { formatDate, formatDateTime } from '../../lib/dates';
import { formatNumber } from '../../lib/displayFormat';
import { isConflict } from '../../lib/errors';
import { HowToCheck, InstructionsCard } from './InstructionsCard';
import { NotFound } from '../NotFound';
import { ApiError } from '../../api/api';
import { missingLines, RESULT_TONE, STATUS_TONE, useDefectLabel, type DefectTarget } from './labels';
import { DefectDialog, DefectsCard, type DefectCapas } from './Defects';
import { NewCapaDialog } from '../capa/CapaDialogs';
import { CapaCards } from '../capa/CapaCards';
import { PhotoStrip, SignatureBlock } from './Media';
import { ApprovalsCard, FlowBanners, FollowUpCard, SecondApproveDialog, SeverityPill } from './InspectionFlow';

/**
 * The height of the inspection's action bar as `--action-bar-h`, so that on a phone, where the bar
 * is fixed above the tab bar, the page can leave room for it under the last question.
 */
function useActionBarHeight() {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!node || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => root.style.setProperty('--action-bar-h', `${node.offsetHeight}px`));
    observer.observe(node);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--action-bar-h');
    };
  }, [node]);
  return setNode;
}

/** One inspection: answer the checklist, submit, and approve or return (QC managers). */
export function InspectionRun() {
  const { id = '' } = useParams();
  const api = useApi();
  const t = useT();
  const text = useText();
  const toast = useToast();
  const client = useQueryClient();
  const navigate = useNavigate();
  const key = qk.inspections(id);
  const query = useQuery({ queryKey: key, queryFn: () => api.getInspection(id) });
  const [dialog, setDialog] = useState<'approve' | 'second' | 'return' | 'delete' | null>(null);
  const actionBar = useActionBarHeight();
  const [defect, setDefect] = useState<DefectTarget | null>(null);
  const [raise, setRaise] = useState<Defect | null>(null);
  const [raiseFromInspection, setRaiseFromInspection] = useState(false);
  const perms = permissions(useMe());
  const defectLabel = useDefectLabel();
  // CAPAs raised from this inspection, to show each defect's CAPA instead of offering a second one.
  const capaList = useQuery({ queryKey: qk.capas('inspection', id), queryFn: () => api.getCapas({ inspectionId: id, pageSize: 200 }), enabled: perms.canSeeCapa });

  const put = (next: Inspection) => {
    client.setQueryData(key, next);
    void client.invalidateQueries({ queryKey: qk.inspections(), exact: false, predicate: (q) => q.queryKey[1] !== id });
  };
  /** After submit, approve or return: others were notified, and this user's own bell may change too. */
  const acted = (next: Inspection) => {
    put(next);
    void client.invalidateQueries({ queryKey: qk.notifications });
    void client.invalidateQueries({ queryKey: qk.approvalSummary });
  };
  const onError = (e: unknown) => {
    if (isConflict(e)) {
      toast.show(t('inspect.stale'));
      void query.refetch();
      setDialog(null);
    } else toast.error(e);
  };

  const answer = useMutation({ mutationFn: (v: { itemId: string; input: AnswerInput }) => api.answer(id, v.itemId, v.input), onSuccess: put, onError });
  const submit = useMutation({ mutationFn: (version: string) => api.submitInspection(id, version), onSuccess: acted, onError });
  const remove = useMutation({
    mutationFn: () => api.deleteInspection(id),
    onSuccess: () => {
      client.removeQueries({ queryKey: key });
      void client.invalidateQueries({ queryKey: qk.inspections() });
      navigate('/inspections', { replace: true });
    },
    onError,
  });

  if (query.isLoading) {
    return (
      <div className="page page--narrow">
        <SkeletonRows rows={8} label={t('common.loading')} />
      </div>
    );
  }
  if (query.error instanceof ApiError && query.error.status === 404) return <NotFound />;
  if (query.isError || !query.data) {
    return (
      <div className="page page--narrow">
        <ErrorState onRetry={() => void query.refetch()} />
      </div>
    );
  }

  const i = query.data;
  const capas: DefectCapas = {
    byDefect: new Map((capaList.data?.items ?? []).filter((c) => c.defectId).map((c) => [c.defectId!, c])),
    // Offered once the list is loaded, so a defect with a CAPA never offers a second one.
    onRaise: perms.canRaiseCapa && capaList.isSuccess ? (d) => (setDefect(null), setRaise(d)) : undefined,
  };
  const hidden = new Set(i.hiddenItemIds ?? []);
  const skipped = new Set(i.hiddenSectionIds ?? []);
  // Progress counts the items on screen (an information item counts once it has a photo), not hidden follow-ups or skipped sections.
  const items = i.content.sections.flatMap((s) => s.items).filter((x) => !hidden.has(x.id));
  const byItem = new Map(i.answers.map((a) => [a.itemId, a]));
  const done = items.filter((x) => (byItem.get(x.id)?.outcome ?? 'None') !== 'None').length;
  const sectionScore = new Map((i.score?.sections ?? []).map((x) => [x.sectionId, x.percent]));
  const skippedNames = i.content.sections.filter((x) => skipped.has(x.id)).map((x) => text(x.title));
  const editable = i.can.canEdit;
  const canChangeDefects = i.can.canEdit || i.can.canApprove;
  const sample = i.sampling.method === 'None' || i.sampleSize <= 0 ? t('inspect.noSampling') : i.sampleSize >= i.lotSize ? t('inspect.sampleAll', { lot: i.lotSize }) : t('inspect.sample', { n: i.sampleSize, lot: i.lotSize });
  const save = (item: TemplateItem, patch: AnswerInput) => {
    const current = byItem.get(item.id);
    const input: AnswerInput = {
      outcome: item.type === 'PassFail' || (item.type === 'YesNo' && current?.outcome === 'NotApplicable') ? (current?.outcome ?? null) : null,
      numberValue: current?.numberValue ?? null,
      textValue: current?.textValue ?? null,
      choices: current?.choices ?? [],
      comment: current?.comment ?? null,
      ...patch,
    };
    answer.mutate({ itemId: item.id, input });
  };

  // Round 5: Delete sits at the top next to Back, so the bottom bar only has the submit and approval buttons.
  const hasActions = i.can.canSubmit || i.can.canApprove || i.can.canSecondApprove;

  return (
    <div className={`page page--narrow${hasActions ? ' page--action-bar' : ''}`}>
      <header className="page-head page-head--stack">
        <PageTopBar fallback="/inspections">
          {i.can.canDelete ? (
            <Button variant="danger" size="md" icon="trash" onClick={() => setDialog('delete')}>
              {t('inspect.delete')}
            </Button>
          ) : null}
        </PageTopBar>
        <div className="run-head">
          <h1 className="h1">{i.number}</h1>
          <Pill tone={STATUS_TONE[i.status]}>{t(`status.${i.status}` as MessageKey)}</Pill>
          {i.result !== 'None' ? <Pill tone={RESULT_TONE[i.result]}>{t(`result.${i.result}` as MessageKey)}</Pill> : null}
          {i.original ? <Pill tone="gray">{t('reinspect.short')}</Pill> : null}
          <SeverityPill inspection={i} />
        </div>
        <p className="secondary">
          {[i.orderNo, [i.itemNo, i.itemName].filter(Boolean).join(' '), i.supplierName ?? i.customerName].filter(Boolean).join(' · ')}
        </p>
        <p className="caption">
          {i.siteCode} · {i.templateName} v{i.templateVersion} · {i.inspectorName} · {formatDateTime(i.createdAt)}
        </p>
        {i.specification ? (
          <p className="caption run-spec">
            <Icon name="doc" size={14} /> {t('inspect.specLine', { code: i.specification.productTypeCode, rev: i.specification.revision })}
            {i.specification.revisionDate ? ` · ${formatDate(i.specification.revisionDate)}` : ''}
          </p>
        ) : null}
      </header>

      {i.status === 'Returned' && i.returnComment ? (
        <Card pad tone="tint" className="run-banner run-banner--red">
          <CardTitle>{t('inspect.returned')}</CardTitle>
          <p>{i.returnComment}</p>
        </Card>
      ) : null}

      <FlowBanners inspection={i} />

      <Card pad className="run-summary">
        <div className="run-summary__row">
          <strong>{sample}</strong>
          <span className="muted">{t('inspect.progress', { done, total: items.length })}</span>
          {answer.isPending ? <span className="caption">{t('inspect.saving')}…</span> : null}
        </div>
        <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={done} aria-label={t('inspect.progress', { done, total: items.length })}>
          <span style={{ width: `${items.length ? (done / items.length) * 100 : 0}%` }} />
        </div>
      </Card>

      <InstructionsCard inspection={i} onRead={() => void query.refetch()} />

      <ScoreCard inspection={i} />

      {i.content.sections
        .filter((section) => !skipped.has(section.id))
        .map((section) => (
        <Card pad key={section.id} className="run-section">
          <CardTitle action={sectionScore.has(section.id) ? <span className="run-section__score">{t('inspect.sectionScore', { percent: formatNumber(sectionScore.get(section.id)!, 1) })}</span> : null}>{text(section.title)}</CardTitle>
          <ol className="run-items">
            {section.items.filter((item) => !hidden.has(item.id)).map((item) => (
              <ItemRow key={item.id} inspection={i} item={item} answer={byItem.get(item.id)} editable={editable} onSave={(patch) => save(item, patch)} onChange={put} onDefect={setDefect} />
            ))}
          </ol>
        </Card>
      ))}
      {skippedNames.length ? <p className="caption run-skipped">{t('inspect.skippedSections', { names: skippedNames.join(', ') })}</p> : null}

      <DefectsCard inspection={i} canChange={canChangeDefects} onOpen={setDefect} capas={capas} />

      {perms.canSeeCapa && capaList.isSuccess && (capaList.data.items.length > 0 || perms.canRaiseCapa) ? (
        <Card pad>
          <CardTitle
            action={
              perms.canRaiseCapa ? (
                <Button size="sm" variant="secondary" icon="wrench" onClick={() => setRaiseFromInspection(true)}>
                  {t('capa.new')}
                </Button>
              ) : null
            }
          >
            {t('capa.inspectionTitle')}
          </CardTitle>
          {capaList.data.items.length === 0 ? <p className="secondary">{t('capa.inspectionNone')}</p> : <CapaCards caption={t('capa.inspectionTitle')} rows={capaList.data.items} />}
        </Card>
      ) : null}

      {editable || i.photos.some((p) => !p.itemId && !p.defectId) ? (
        <Card pad>
          <CardTitle>{t('inspect.otherPhotos')}</CardTitle>
          {editable ? <p className="caption">{t('inspect.otherPhotosHelp')}</p> : null}
          <PhotoStrip inspection={i} photos={i.photos.filter((p) => !p.itemId && !p.defectId)} itemId={null} editable={editable} onChange={put} />
        </Card>
      ) : null}

      <Card pad>
        <CardTitle>{t('inspect.result')}</CardTitle>
        <table className="counts">
          <thead>
            <tr>
              <th scope="col">{t('inspect.severity')}</th>
              <th scope="col">{t('inspect.found')}</th>
              <th scope="col">{t('inspect.accept')}</th>
              <th scope="col">{t('inspect.reject')}</th>
            </tr>
          </thead>
          <tbody>
            {i.counts.map((c) => (
              <tr key={c.severity} className={c.reject !== null && c.found >= c.reject ? 'counts__over' : undefined}>
                <th scope="row">{t(`severity.${c.severity}` as MessageKey)}</th>
                <td>{c.found}</td>
                <td>{c.accept ?? '–'}</td>
                <td>{c.reject ?? '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="run-result">
          {t('inspect.computed', { result: t(`result.${i.computedResult}` as MessageKey) })}
          {i.overrideComment ? <span className="muted"> · {i.overrideComment}</span> : null}
        </p>
        {i.approvedByName ? (
          <p className="caption">
            {t('inspect.approved')}: {i.approvedByName} · {formatDateTime(i.approvedAt)}
          </p>
        ) : null}
      </Card>

      <ApprovalsCard inspection={i} />

      <FollowUpCard inspection={i} />

      <ReportCard inspection={i} />

      <ShareCard inspection={i} onDone={acted} onError={onError} />

      {editable && i.missing.length > 0 ? (
        <Card pad className="run-missing">
          <CardTitle>{t('inspect.notReady')}</CardTitle>
          <ul>
            {missingLines(i, t, text).map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </Card>
      ) : null}

      <div ref={actionBar} className="sticky-actions run-actions">
        {i.can.canSubmit ? (
          <Button block icon="send" disabled={i.missing.length > 0 || answer.isPending} loading={submit.isPending} onClick={() => submit.mutate(i.version)}>
            {i.requiresApproval ? t('inspect.submitApproval') : t('inspect.submit')}
          </Button>
        ) : null}
        {i.can.canApprove ? (
          <div className="sticky-actions__pair">
            <Button variant="secondary" onClick={() => setDialog('return')}>
              {t('inspect.return')}
            </Button>
            <Button icon="check" onClick={() => setDialog('approve')}>
              {t('inspect.approve')}
            </Button>
          </div>
        ) : null}
        {i.can.canSecondApprove ? (
          <div className="sticky-actions__pair">
            <Button variant="secondary" onClick={() => setDialog('return')}>
              {t('inspect.return')}
            </Button>
            <Button icon="check" onClick={() => setDialog('second')}>
              {t('approval2.give')}
            </Button>
          </div>
        ) : null}
      </div>

      {defect ? <DefectDialog inspection={i} target={defect} canChange={canChangeDefects} onDone={put} onClose={() => setDefect(null)} capas={capas} /> : null}
      {raiseFromInspection ? <NewCapaDialog inspection={{ id: i.id, siteId: i.siteId, number: i.number }} onClose={() => setRaiseFromInspection(false)} /> : null}
      {raise ? <NewCapaDialog defect={{ id: raise.id, siteId: i.siteId, severity: raise.severity, label: defectLabel(raise), inspectionNumber: i.number }} onClose={() => setRaise(null)} /> : null}
      {dialog === 'approve' ? <ApproveDialog inspection={i} onDone={(x) => (acted(x), setDialog(null))} onError={onError} onClose={() => setDialog(null)} /> : null}
      {dialog === 'second' ? <SecondApproveDialog inspection={i} onDone={(x) => (acted(x), setDialog(null))} onError={onError} onClose={() => setDialog(null)} /> : null}
      {dialog === 'return' ? <ReturnDialog inspection={i} onDone={(x) => (acted(x), setDialog(null))} onError={onError} onClose={() => setDialog(null)} /> : null}
      {dialog === 'delete' ? (
        <Modal
          title={t('inspect.delete')}
          onClose={() => setDialog(null)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setDialog(null)}>
                {t('common.cancel')}
              </Button>
              <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate()}>
                {t('inspect.delete')}
              </Button>
            </>
          }
        >
          <p>{t('inspect.deleteConfirm')}</p>
        </Modal>
      ) : null}
    </div>
  );
}

/**
 * Sharing with the supplier (R3): an approved or closed inspection with a supplier can be shared
 * with that supplier's users by a QC manager of the site or an admin, and taken back. Shown to
 * everyone once shared; the button only to those who may share.
 */
function ShareCard({ inspection: i, onDone, onError }: { inspection: Inspection; onDone: (next: Inspection) => void; onError: (e: unknown) => void }) {
  const api = useApi();
  const t = useT();
  const toast = useToast();
  const share = useMutation({
    mutationFn: (shared: boolean) => api.shareInspection(i.id, { version: i.version, shared }),
    onSuccess: (next, shared) => {
      onDone(next);
      toast.show(shared ? t('share.done', { supplier: next.supplierName ?? '' }) : t('share.withdrawn'));
    },
    onError,
  });
  const canShare = !!i.can.canShare;
  if (!i.supplierId || (!canShare && !i.sharedWithSupplierAt)) return null;
  const supplier = i.supplierName ?? '';
  return (
    <Card pad>
      <CardTitle
        action={
          canShare ? (
            i.sharedWithSupplierAt ? (
              <Button size="sm" variant="ghost" loading={share.isPending} onClick={() => share.mutate(false)}>
                {t('share.withdraw')}
              </Button>
            ) : (
              <Button size="sm" variant="secondary" icon="send" loading={share.isPending} onClick={() => share.mutate(true)}>
                {t('share.share')}
              </Button>
            )
          ) : null
        }
      >
        {t('share.title')}
      </CardTitle>
      {i.sharedWithSupplierAt ? (
        <p className="secondary">
          <Pill small tone="green">
            {t('portal.shared')}
          </Pill>{' '}
          {t('share.shared', { supplier, time: formatDateTime(i.sharedWithSupplierAt), name: i.sharedWithSupplierByName ?? '' })}
        </p>
      ) : (
        <p className="secondary">{t('share.notShared', { supplier })}</p>
      )}
    </Card>
  );
}

/** Download the PDF report in a chosen language (default: the user's own). Available in every status. */
function ReportCard({ inspection }: { inspection: Inspection }) {
  const api = useApi();
  const { language, t } = useI18n();
  const toast = useToast();
  const [lang, setLang] = useState<LanguageCode>(language);
  const download = useMutation({
    mutationFn: () => api.downloadReport(inspection.id, lang),
    onSuccess: (f) => saveBlob(f.blob, f.fileName),
    onError: (e) => toast.error(e),
  });
  return (
    <Card pad className="run-report">
      <CardTitle>{t('report.title')}</CardTitle>
      <div className="run-report__row">
        <Select aria-label={t('report.language')} value={lang} onChange={(e) => setLang(e.target.value as LanguageCode)} options={LANGUAGES.map((l) => ({ value: l.code, label: l.label }))} />
        <Button variant="secondary" icon="download" loading={download.isPending} onClick={() => download.mutate()}>
          {t('report.download')}
        </Button>
      </div>
      {inspection.status !== 'Approved' ? <p className="caption">{t('report.draftNote')}</p> : null}
    </Card>
  );
}

/** Limits in the display language's number format ("11,7 – 12,3 mm" in Danish). */
function limitsText(item: TemplateItem): string {
  const unit = item.unit ? ` ${item.unit}` : '';
  const n = (v: number) => formatNumber(v, 4);
  if (item.min !== null && item.max !== null) return `${n(item.min)} – ${n(item.max)}${unit}`;
  if (item.min !== null) return `≥ ${n(item.min)}${unit}`;
  if (item.max !== null) return `≤ ${n(item.max)}${unit}`;
  return '';
}

/** One checklist item with the control for its type. Text and numbers save when the field is left. */
function ItemRow({ inspection, item, answer, editable, onSave, onChange, onDefect }: { inspection: Inspection; item: TemplateItem; answer: Answer | undefined; editable: boolean; onSave: (patch: AnswerInput) => void; onChange: (next: Inspection) => void; onDefect: (target: DefectTarget) => void }) {
  const t = useT();
  const text = useText();
  const outcome = answer?.outcome ?? 'None';
  const [commentOpen, setCommentOpen] = useState(false);
  const [number, setNumber] = useState<number | null>(answer?.numberValue ?? null);
  const [value, setValue] = useState(answer?.textValue ?? '');
  const [comment, setComment] = useState(answer?.comment ?? '');
  const limits = limitsText(item);
  const help = text(item.help);
  const label = text(item.text);
  const photos = inspection.photos.filter((p) => p.itemId === item.id);
  const defects = inspection.defects.filter((d) => d.itemId === item.id);
  const defectLabel = useDefectLabel();
  const followUp = inspection.content.sections.flatMap((s) => s.items).some((x) => (x.rules ?? []).some((r) => r.showItemIds.includes(item.id)));
  const na = outcome === 'NotApplicable';
  const [low, high] = [text(item.lowLabel), text(item.highLabel)];

  let control: React.ReactNode;
  switch (item.type) {
    case 'PassFail':
      control = (
        <Segmented
          mode="radio"
          block
          ariaLabel={label}
          options={[
            { value: 'Pass', label: t('inspect.pass') },
            { value: 'Fail', label: t('inspect.fail') },
            { value: 'NotApplicable', label: t('inspect.na') },
          ]}
          value={outcome === 'None' ? null : outcome}
          onChange={(v) => editable && onSave({ outcome: v })}
        />
      );
      break;
    case 'YesNo':
      control = (
        <Segmented
          mode="radio"
          block
          ariaLabel={label}
          options={[...item.choices.map((c) => ({ value: c.id, label: text(c.text) })), { value: '__na', label: t('inspect.na') }]}
          value={na ? '__na' : (answer?.choices[0] ?? null)}
          onChange={(v) => editable && onSave(v === '__na' ? { outcome: 'NotApplicable', choices: [] } : { outcome: null, choices: [v] })}
        />
      );
      break;
    case 'Measurement':
    case 'Number':
      control = (
        <div className="run-number">
          <NumberValueInput aria-label={label} decimals={3} value={number} disabled={!editable} onNumberChange={setNumber} onBlur={() => number !== (answer?.numberValue ?? null) && onSave({ numberValue: number })} />
          {item.unit ? <span className="muted">{item.unit}</span> : null}
        </div>
      );
      break;
    case 'Counter':
      control = <CounterInput label={label} value={answer?.numberValue ?? null} unit={item.unit} disabled={!editable} onChange={(v) => onSave({ numberValue: v })} />;
      break;
    case 'Rating':
      control = <StarRating label={label} value={answer?.numberValue ?? null} max={range(item)[1]} disabled={!editable} onChange={(v) => onSave({ numberValue: v })} />;
      break;
    case 'Scale': {
      const [min, max] = range(item);
      control = <ScaleButtons label={label} value={answer?.numberValue ?? null} min={min} max={max} passMark={item.passThreshold} lowLabel={low} highLabel={high} disabled={!editable} onChange={(v) => onSave({ numberValue: v })} />;
      break;
    }
    case 'Slider': {
      const [min, max] = range(item);
      control = <ColourSlider label={label} value={answer?.numberValue ?? null} min={min} max={max} step={stepOf(item)} passMark={item.passThreshold} lowLabel={low} highLabel={high} disabled={!editable} onChange={(v) => onSave({ numberValue: v })} />;
      break;
    }
    case 'Text':
      control = <Textarea aria-label={label} rows={2} value={value} disabled={!editable} onChange={(e) => setValue(e.target.value)} onBlur={() => value !== (answer?.textValue ?? '') && onSave({ textValue: value })} />;
      break;
    case 'Date':
      control = <DateAnswer label={label} value={answer?.textValue ?? null} disabled={!editable} onChange={(v) => onSave({ textValue: v })} />;
      break;
    case 'Time':
      control = <TimeAnswer label={label} value={answer?.textValue ?? null} disabled={!editable} onChange={(v) => onSave({ textValue: v })} />;
      break;
    case 'SingleChoice':
      control =
        item.choices.length <= 4 ? (
          <Segmented mode="radio" block ariaLabel={label} options={item.choices.map((c) => ({ value: c.id, label: text(c.text) }))} value={answer?.choices[0] ?? null} onChange={(v) => editable && onSave({ choices: [v] })} />
        ) : (
          <Select aria-label={label} placeholder="" disabled={!editable} options={item.choices.map((c) => ({ value: c.id, label: text(c.text) }))} value={answer?.choices[0] ?? ''} onChange={(e) => onSave({ choices: e.target.value ? [e.target.value] : [] })} />
        );
      break;
    case 'MultiChoice':
      control = <ChoiceChips label={label} options={item.choices.map((c) => ({ id: c.id, label: text(c.text), fail: c.isFail }))} value={answer?.choices ?? []} disabled={!editable} onChange={(v) => onSave({ choices: v })} />;
      break;
    case 'Signature':
      control = <SignatureBlock inspection={inspection} itemId={item.id} editable={editable} onChange={onChange} />;
      break;
  }
  const photoNeeded = (inspection.photoRequiredItemIds ?? (outcome === 'Fail' && item.photoOnFail ? [item.id] : [])).includes(item.id);
  const needsPhoto = photoNeeded && photos.length === 0;
  const needsComment = (inspection.commentRequiredItemIds ?? []).includes(item.id) && !answer?.comment?.trim();
  const photoHint = item.photoRequired ? t('inspect.photoAlways') : outcome === 'Fail' && item.photoOnFail ? t('inspect.photoRequired') : t('inspect.photoByAnswer');
  const canComment = item.type !== 'Text' && item.type !== 'Signature';
  const scored = item.type === 'Rating' || item.type === 'Scale' || item.type === 'Slider';

  return (
    <li className={`run-item${outcome === 'Fail' ? ' run-item--fail' : outcome === 'Pass' && item.type !== 'Info' ? ' run-item--pass' : ''}${followUp ? ' run-item--follow' : ''}`}>
      <div className="run-item__head">
        <span className="run-item__text">
          {followUp ? <span className="run-item__tag">{t('inspect.followUp')}</span> : null}
          {label}
          {item.required && item.type !== 'Info' ? (
            <span className="run-item__req" aria-label={t('inspect.required')}>
              {' '}
              *
            </span>
          ) : null}
        </span>
        {outcome === 'Fail' ? (
          <Pill small tone={item.severity === 'Minor' ? 'amber' : 'red'}>
            {t(`severity.${item.severity}` as MessageKey)}
          </Pill>
        ) : outcome === 'Pass' && item.type !== 'PassFail' && item.type !== 'Info' ? (
          <Pill small tone="green">
            {t('inspect.pass')}
          </Pill>
        ) : null}
      </div>
      {help ? <p className="caption">{help}</p> : null}
      {item.howToCheck ? <HowToCheck inspection={inspection} documentId={item.howToCheck.documentId} page={item.howToCheck.page} /> : null}
      {limits ? (
        <p className="caption">
          {t('inspect.limits')}: {limits}
          {item.nominal !== null ? ` · ${t('inspect.nominal')}: ${formatNumber(item.nominal, 4)}${item.unit ? ` ${item.unit}` : ''}` : ''}
        </p>
      ) : null}
      {item.spec ? (
        <p className="caption run-item__spec">
          {item.spec.characteristic}
          {item.spec.criticalToQuality ? (
            <>
              {' '}
              <Pill small tone="red">
                {t('inspect.ctq')}
              </Pill>
            </>
          ) : null}
          {item.spec.drawingRef ? ` · ${t('inspect.drawing', { ref: item.spec.drawingRef })}` : ''}
        </p>
      ) : null}
      {scored && item.passThreshold !== null && item.passThreshold !== undefined ? <p className="caption">{t('inspect.passMark', { value: formatNumber(item.passThreshold, 3) })}</p> : null}
      {control}
      {na && item.type !== 'PassFail' && item.type !== 'YesNo' ? <p className="caption">{t('inspect.na')}</p> : null}
      {needsPhoto && editable ? <p className="run-item__need">{photoHint}</p> : null}
      {needsComment && editable ? <p className="run-item__need">{t('inspect.commentByAnswer')}</p> : null}
      {item.type === 'Signature' ? null : <PhotoStrip prominent={needsPhoto || item.type === 'Info'} inspection={inspection} photos={photos} itemId={item.id} editable={editable} onChange={onChange} />}
      {defects.map((d) => (
        <button key={d.id} type="button" className="link-button run-item__defect" onClick={() => onDefect({ defect: d })}>
          {t('defect.onItem', { text: `${defectLabel(d)} (${formatNumber(d.quantity, 2)})` })}
        </button>
      ))}
      {outcome === 'Fail' && editable && defects.length === 0 ? (
        <button type="button" className="link-button" onClick={() => onDefect({ itemId: item.id })}>
          {t('defect.log')}
        </button>
      ) : null}
      {!canComment ? null : commentOpen || answer?.comment || needsComment ? (
        <Textarea
          aria-label={t('inspect.comment')}
          placeholder={t('inspect.comment')}
          rows={2}
          value={comment}
          disabled={!editable}
          aria-invalid={needsComment || undefined}
          onChange={(e) => setComment(e.target.value)}
          onBlur={() => comment !== (answer?.comment ?? '') && onSave({ comment })}
        />
      ) : editable ? (
        <button type="button" className="link-button" onClick={() => setCommentOpen(true)}>
          {t('inspect.addComment')}
        </button>
      ) : null}
    </li>
  );
}

/** The weighted score (Release 4, P13): the percentage, the pass mark and the sections. */
function ScoreCard({ inspection: i }: { inspection: Inspection }) {
  const t = useT();
  const text = useText();
  const rule = i.content.scoring?.rule;
  if (rule !== 'Score' && rule !== 'Both') return null;
  const s = i.score;
  const pass = s?.passPercent ?? i.content.scoring?.passPercent ?? null;
  return (
    <Card pad className="run-score">
      <CardTitle>{t('inspect.score')}</CardTitle>
      {s ? (
        <>
          <div className="run-score__head">
            <strong className={`run-score__value run-score__value--${s.passed ? 'pass' : 'fail'}`}>{formatNumber(s.percent, 1)} %</strong>
            <Pill tone={s.passed ? 'green' : 'red'}>{s.passed ? t('inspect.scoreReached') : t('inspect.scoreBelow')}</Pill>
          </div>
          <div className="run-score__bar" role="img" aria-label={`${formatNumber(s.percent, 1)} %${pass !== null ? ` · ${t('inspect.scorePass', { pass: formatNumber(pass, 1) })}` : ''}`}>
            <span className={`run-score__fill run-score__fill--${s.passed ? 'pass' : 'fail'}`} style={{ width: `${Math.min(100, s.percent)}%` }} />
            {pass !== null ? <span className="run-score__mark" style={{ left: `${pass}%` }} /> : null}
          </div>
          <ul className="run-score__sections">
            {s.sections.map((x) => {
              const section = i.content.sections.find((y) => y.id === x.sectionId);
              return (
                <li key={x.sectionId}>
                  <span>{section ? text(section.title) : x.sectionId}</span>
                  <span className="run-score__pct">{formatNumber(x.percent, 1)} %</span>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <p className="secondary">{t('inspect.scoreNone')}</p>
      )}
      <p className="caption">
        {pass !== null ? `${t('inspect.scorePass', { pass: formatNumber(pass, 1) })} · ` : ''}
        {rule === 'Score' ? t('inspect.scoreRuleScore') : t('inspect.scoreRuleBoth')}
      </p>
    </Card>
  );
}

function ApproveDialog({ inspection, onDone, onError, onClose }: { inspection: Inspection; onDone: (x: Inspection) => void; onError: (e: unknown) => void; onClose: () => void }) {
  const api = useApi();
  const t = useT();
  const start: InspectionResult = inspection.computedResult === 'None' ? 'Pass' : inspection.computedResult;
  const [result, setResult] = useState<InspectionResult>(start);
  const [comment, setComment] = useState('');
  const differs = result !== inspection.computedResult;
  const approve = useMutation({ mutationFn: () => api.approveInspection(inspection.id, { version: inspection.version, result, comment: comment.trim() || null }), onSuccess: onDone, onError });
  return (
    <Modal
      title={t('inspect.approve')}
      subtitle={t('inspect.computed', { result: t(`result.${inspection.computedResult}` as MessageKey) })}
      onClose={onClose}
      onSubmit={() => approve.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" icon="check" disabled={differs && !comment.trim()} loading={approve.isPending}>
            {t('inspect.approve')}
          </Button>
        </>
      }
    >
      <div className="field">
        <span className="field__label">{t('inspect.overrideResult')}</span>
        <Segmented<InspectionResult>
          mode="radio"
          block
          ariaLabel={t('inspect.overrideResult')}
          options={(['Pass', 'ConditionalPass', 'Fail'] as const).map((r) => ({ value: r, label: t(`result.${r}`) }))}
          value={result}
          onChange={setResult}
        />
      </div>
      {differs && result !== 'Fail' ? <p className="caption">{t('approval2.overrideNote')}</p> : null}
      {differs ? <Field label={t('inspect.overrideReason')}>{(p) => <Textarea {...p} rows={3} value={comment} onChange={(e) => setComment(e.target.value)} />}</Field> : null}
    </Modal>
  );
}

function ReturnDialog({ inspection, onDone, onError, onClose }: { inspection: Inspection; onDone: (x: Inspection) => void; onError: (e: unknown) => void; onClose: () => void }) {
  const api = useApi();
  const t = useT();
  const [comment, setComment] = useState('');
  const send = useMutation({ mutationFn: () => api.returnInspection(inspection.id, { version: inspection.version, comment: comment.trim() }), onSuccess: onDone, onError });
  return (
    <Modal
      title={t('inspect.return')}
      onClose={onClose}
      onSubmit={() => send.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" disabled={!comment.trim()} loading={send.isPending}>
            {t('inspect.return')}
          </Button>
        </>
      }
    >
      {/* Round 5: the reason has the focus; on a phone the sheet keeps it and the buttons above the keyboard. */}
      <Field label={t('inspect.returnReason')}>{(p) => <Textarea {...p} rows={3} data-autofocus value={comment} onChange={(e) => setComment(e.target.value)} />}</Field>
    </Modal>
  );
}
