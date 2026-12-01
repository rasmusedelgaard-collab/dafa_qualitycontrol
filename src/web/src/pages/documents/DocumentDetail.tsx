import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ApiError } from '../../api/api';
import type { DocumentRevision, InstructionDocument } from '../../api/types';
import { permissions, qk, useApi, useLookups, useMe } from '../../app/context';
import { Avatar, Button, Card, CardTitle, ErrorState, Icon, PageTopBar, Pill, Select, SkeletonRows, useToast } from '../../components';
import { useI18n, useT, useText, type MessageKey } from '../../i18n';
import { formatDate, formatDateTime } from '../../lib/dates';
import { isConflict } from '../../lib/errors';
import { saveBlob } from '../../lib/format';
import { NotFound } from '../NotFound';
import { DecisionDialog, EditDocumentDialog, LinkDialog, RetireDialog, UploadVersionDialog } from './DocumentDialogs';
import { DocStatusPill, fileSize, kindLabel, LANGUAGE_LABEL, ReadBar, REVISION_TONE, revisionStatusLabel } from './labels';

type Dialog = 'upload' | 'approve' | 'return' | 'edit' | 'retire' | 'links';

/** Settings › Documents › one document: workflow, current version, versions, compare, approvals, links, readers and history. */
export function DocumentDetail() {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const api = useApi();
  const t = useT();
  const toast = useToast();
  const client = useQueryClient();
  const navigate = useNavigate();
  const key = qk.documents(id);
  const query = useQuery({ queryKey: key, queryFn: () => api.getDocument(id) });
  const [dialog, setDialog] = useState<Dialog | null>(params.get('upload') === '1' ? 'upload' : null);
  const put = (next: InstructionDocument) => {
    client.setQueryData(key, next);
    void client.invalidateQueries({ queryKey: qk.documents(), predicate: (q) => q.queryKey[1] !== id });
    void client.invalidateQueries({ queryKey: qk.approvalSummary });
    void client.invalidateQueries({ queryKey: qk.notifications });
  };
  const onConflict = () => {
    toast.show(t('doc.stale'));
    void query.refetch();
    setDialog(null);
  };
  const onError = (e: unknown) => (isConflict(e) ? onConflict() : toast.error(e));
  const submit = useMutation({ mutationFn: (r: DocumentRevision) => api.submitDocumentRevision(id, r.id), onSuccess: (d) => (put(d), toast.show(t('doc.upload.sent'))), onError });
  const remove = useMutation({
    mutationFn: (r: DocumentRevision) => api.deleteDocumentDraft(id, r.id),
    onSuccess: (d) => {
      if (d) return put(d);
      client.removeQueries({ queryKey: key });
      void client.invalidateQueries({ queryKey: qk.documents() });
      navigate('/settings/documents', { replace: true });
    },
    onError,
  });
  const review = useMutation({ mutationFn: () => api.recordDocumentReview(id), onSuccess: (d) => (put(d), toast.show(t('doc.reviewRecorded'))), onError });
  const remind = useMutation({ mutationFn: () => api.remindDocumentReaders(id), onSuccess: (d) => (put(d), toast.show(t('doc.reminded'))), onError });
  const exportReaders = useMutation({ mutationFn: () => api.exportDocumentReaders(id), onSuccess: (f) => saveBlob(f.blob, f.fileName), onError });

  if (query.isLoading) return <SkeletonRows rows={8} label={t('common.loading')} />;
  if (query.error instanceof ApiError && query.error.status === 404) return <NotFound />;
  if (query.isError || !query.data) return <ErrorState onRetry={() => void query.refetch()} />;
  const d = query.data;
  const can = d.can;
  const current = d.revisions.find((r) => r.id === d.currentRevisionId) ?? null;
  const pending = d.revisions.find((r) => r.id === d.pendingRevisionId) ?? null;
  const closeDialog = () => {
    setDialog(null);
    if (params.get('upload')) setParams({}, { replace: true });
  };
  const languages = [...new Set((current ?? pending)?.files.map((f) => f.language) ?? [])];
  const enFile = (r: DocumentRevision | null) => r?.files.find((f) => f.language === 'en') ?? r?.files[0];
  const download = (r: DocumentRevision) => api.documentFileUrl(d.id, r.id, 'en', true);

  return (
    <div className="doc-page">
      <PageTopBar fallback="/settings/documents">
        {pending && can.canDeleteDraft ? (
          <Button variant="danger" size="md" icon="trash" disabled={submit.isPending} loading={remove.isPending} onClick={() => remove.mutate(pending)}>
            {t('doc.deleteDraft')}
          </Button>
        ) : null}
      </PageTopBar>
      <nav className="doc-crumbs caption" aria-label={t('doc.breadcrumb')}>
        <Link to="/settings">{t('nav.settings')}</Link> <span aria-hidden="true">›</span> <Link to="/settings/documents">{t('doc.title')}</Link> <span aria-hidden="true">›</span> <span>{d.number}</span>
      </nav>
      <header className="doc-head">
        <div className="doc-head__text">
          <h2 className="h1">{d.title}</h2>
          <div className="doc-pills">
            {d.status === 'Retired' ? <DocStatusPill status="Retired" /> : null}
            {current ? <Pill tone={d.status === 'ReviewDue' ? 'amber' : 'green'}>{t('doc.revApproved', { rev: current.revision })}</Pill> : null}
            {pending ? <Pill tone={pending.status === 'InReview' ? 'amber' : pending.status === 'Approved' ? 'green' : 'gray'}>{t(`doc.pending.${pending.status}` as MessageKey, { rev: pending.revision, date: formatDate(pending.effectiveAt) })}</Pill> : null}
            <Pill tone="gray">
              {d.number} · {kindLabel(t, d.kind)}
            </Pill>
            <Pill tone="gray">{t('doc.ownerIs', { name: d.ownerName })}</Pill>
            <Pill tone="gray">{d.siteCode === 'Group' ? (d.siteCodes.length ? t('doc.groupAt', { sites: d.siteCodes.join(', ') }) : t('doc.groupAll')) : d.siteCodes.length > 1 ? t('doc.siteUsedIn', { site: d.siteCode, sites: d.siteCodes.filter((c) => c !== d.siteCode).join(', ') }) : t('doc.siteIs', { site: d.siteCode })}</Pill>
            {languages.length ? <Pill tone="gray">{t('doc.languages', { list: languages.map((l) => l.toUpperCase()).join(', ') })}</Pill> : null}
            {d.shareWithSupplier ? <Pill tone="blue">{t('doc.sharedShort')}</Pill> : null}
          </div>
        </div>
        <div className="doc-head-actions">
          {current && enFile(current) ? (
            <a className="btn btn--secondary btn--md" href={download(current)} download={enFile(current)!.fileName}>
              <Icon name="download" size={16} /> {t('doc.downloadRev', { rev: current.revision })}
            </a>
          ) : null}
          {d.revisions.length > 1 ? (
            <a className="btn btn--secondary btn--md" href="#doc-compare">
              <Icon name="compare" size={16} /> {t('doc.compare')}
            </a>
          ) : null}
          {can.canNewRevision ? (
            <Button icon="upload" size="md" onClick={() => setDialog('upload')}>
              {t('doc.uploadNew')}
            </Button>
          ) : can.canEditDraft ? (
            <Button icon="edit" size="md" onClick={() => setDialog('upload')}>
              {t('doc.editDraft', { rev: pending!.revision })}
            </Button>
          ) : null}
        </div>
      </header>

      {d.retiredAt ? (
        <Card pad tone="tint" className="run-banner run-banner--amber">
          <CardTitle>{t('doc.retiredOn', { date: formatDate(d.retiredAt) })}</CardTitle>
          <p>{d.retiredReason ?? t('doc.retiredText')}</p>
        </Card>
      ) : null}

      {pending ? (
        <WorkflowCard
          doc={d}
          revision={pending}
          current={current}
          onApprove={() => setDialog('approve')}
          onReturn={() => setDialog('return')}
          onSubmit={() => submit.mutate(pending)}
          onEdit={() => setDialog('upload')}
          busy={submit.isPending || remove.isPending}
        />
      ) : null}

      <div className="capa-layout doc-layout">
        <div className="capa-main">
          <CurrentCard doc={d} current={current} onReview={can.canRecordReview ? () => review.mutate() : undefined} reviewing={review.isPending} />
          <VersionsCard doc={d} />
          {d.revisions.length > 1 ? <CompareCard doc={d} /> : null}
        </div>
        <div className="capa-side">
          {pending || current ? <ApprovalsCard doc={d} revision={pending ?? current!} /> : null}
          <LinksCard doc={d} onEdit={can.canEdit ? () => setDialog('links') : undefined} />
          {d.requiresRead && current ? <ReadersCard doc={d} revision={current} onRemind={can.canRemind ? () => remind.mutate() : undefined} reminding={remind.isPending} onExport={() => exportReaders.mutate()} /> : null}
          <DetailsCard doc={d} onEdit={can.canEdit ? () => setDialog('edit') : undefined} onRetire={can.canRetire ? () => setDialog('retire') : undefined} />
          <HistoryCard doc={d} />
        </div>
      </div>

      {dialog === 'upload' && (can.canNewRevision || can.canEditDraft) ? <UploadVersionDialog doc={d} draft={pending?.status === 'Draft' ? pending : null} onClose={closeDialog} onDone={put} /> : null}
      {(dialog === 'approve' || dialog === 'return') && pending ? <DecisionDialog doc={d} revision={pending} mode={dialog} onClose={closeDialog} onDone={put} /> : null}
      {dialog === 'edit' ? <EditDocumentDialog doc={d} onClose={closeDialog} onDone={put} onConflict={onConflict} /> : null}
      {dialog === 'retire' ? <RetireDialog doc={d} onClose={closeDialog} onDone={put} onConflict={onConflict} /> : null}
      {dialog === 'links' ? <LinkDialog doc={d} onClose={closeDialog} onDone={put} /> : null}
    </div>
  );
}

function WorkflowCard({
  doc: d,
  revision: r,
  current,
  onApprove,
  onReturn,
  onSubmit,
  onEdit,
  busy,
}: {
  doc: InstructionDocument;
  revision: DocumentRevision;
  current: DocumentRevision | null;
  onApprove: () => void;
  onReturn: () => void;
  onSubmit: () => void;
  onEdit: () => void;
  busy: boolean;
}) {
  const t = useT();
  const me = useMe();
  const can = d.can;
  const waiting = d.approvers.filter((a) => a.status === 'Waiting').map((a) => a.name);
  const step = r.status === 'Draft' ? 0 : r.status === 'InReview' ? 1 : 2;
  const hasEn = r.files.some((f) => f.language === 'en');
  const steps = [
    { title: t('doc.rev.Draft'), text: r.status === 'Draft' ? (hasEn ? (r.changeNote ? t('doc.wf.draftReady') : t('doc.wf.draftNoNote')) : t('doc.wf.draftNoFile')) : t('doc.wf.uploaded', { date: formatDate(r.createdAt), name: r.createdByName }) },
    { title: t('doc.rev.InReview'), text: r.status === 'InReview' ? (waiting.length ? t('doc.wf.waitingFor', { names: waiting.join(', ') }) : t('doc.wf.noApprover')) : r.status === 'Draft' ? t('doc.wf.notSent') : t('doc.wf.approvedBy', { name: r.approvedByName ?? '' }) },
    { title: t('doc.rev.Approved'), text: r.effectiveAt ? t('doc.wf.effectiveOn', { date: formatDate(r.effectiveAt) }) : r.plannedEffective ? t('doc.wf.planned', { date: formatDate(r.plannedEffective) }) : t('doc.wf.onApproval') },
    { title: current ? t('doc.wf.supersededTitle', { rev: current.revision }) : t('doc.wf.firstIssue'), text: d.requiresRead && r.changeKind === 'Content' ? t('doc.wf.askRead', { rev: r.revision }) : d.requiresRead ? t('doc.wf.readsCount') : t('doc.wf.noRead') },
  ];
  return (
    <Card pad className="doc-workflow">
      <CardTitle action={<span className="caption">{t('doc.wf.started', { date: formatDate(r.createdAt), name: r.createdByName })}</span>}>{t('doc.wf.title', { rev: r.revision })}</CardTitle>
      <ol className="doc-steps">
        {steps.map((s, i) => (
          <li key={i} className={`doc-step${i < step ? ' doc-step--done' : i === step ? ' doc-step--now' : ''}`}>
            <span className="doc-step__dot" aria-hidden="true">
              {i < step ? <Icon name="check" size={14} stroke={2.6} /> : i + 1}
            </span>
            <span className="doc-step__text">
              <strong>{s.title}</strong>
              <span className="caption">{s.text}</span>
            </span>
          </li>
        ))}
      </ol>
      {r.returnComment && r.status === 'Draft' ? (
        <p className="doc-callout doc-callout--amber">
          <Icon name="alert" size={16} /> <strong>{t('doc.wf.sentBack')}</strong> {r.returnComment}
        </p>
      ) : null}
      {can.canApprove ? (
        <p className="doc-callout">
          <Icon name="alert" size={16} /> <strong>{t('doc.wf.askedYou', { rev: r.revision })}</strong> {current ? t('doc.wf.untilThen', { rev: current.revision }) : t('doc.wf.untilThenNone')}
        </p>
      ) : r.status === 'InReview' && r.createdById === me.id ? (
        <p className="caption">{t('doc.wf.ownUpload')}</p>
      ) : null}
      <div className="doc-actions">
        {can.canApprove ? (
          <Button icon="check" onClick={onApprove}>
            {t('doc.approveRev', { rev: r.revision })}
          </Button>
        ) : null}
        {can.canReturn ? (
          <Button variant="secondary" onClick={onReturn}>
            {t('doc.sendBack')}
          </Button>
        ) : null}
        {can.canSubmit ? (
          <Button icon="send" loading={busy} onClick={onSubmit}>
            {t('doc.upload.send')}
          </Button>
        ) : null}
        {can.canEditDraft ? (
          <Button variant="secondary" icon="edit" onClick={onEdit}>
            {t('doc.editDraft', { rev: r.revision })}
          </Button>
        ) : null}
        {can.canApprove ? <span className="caption">{t('doc.wf.approveHint')}</span> : null}
      </div>
    </Card>
  );
}

function CurrentCard({ doc: d, current, onReview, reviewing }: { doc: InstructionDocument; current: DocumentRevision | null; onReview?: () => void; reviewing: boolean }) {
  const t = useT();
  const api = useApi();
  const { language } = useI18n();
  if (!current) {
    return (
      <Card pad>
        <CardTitle>{t('doc.currentTitle')}</CardTitle>
        <p className="muted">{t('doc.noCurrent')}</p>
      </Card>
    );
  }
  const en = current.files.find((f) => f.language === 'en') ?? current.files[0];
  const others = current.files.filter((f) => f !== en);
  return (
    <Card pad>
      <CardTitle action={<Pill tone="green">{t('doc.revEffective', { rev: current.revision, date: formatDate(current.effectiveAt) })}</Pill>}>{t('doc.currentTitle')}</CardTitle>
      <div className="doc-current">
        <div className="doc-thumb" aria-hidden="true">
          <span />
          <span />
          <span className="doc-thumb__block" />
          <span />
          <span />
          <span className="doc-thumb__page">{current.pageCount ? `1/${current.pageCount}` : en?.fileType.toUpperCase()}</span>
        </div>
        <div className="doc-current__facts">
          <dl className="capa-facts doc-facts">
            {en ? (
              <div>
                <dt>{t('doc.file')}</dt>
                <dd>
                  {en.fileName} · {fileSize(en.size)}
                </dd>
              </div>
            ) : null}
            {others.length ? (
              <div>
                <dt>{t('doc.alsoIn')}</dt>
                <dd>{others.map((f) => `${LANGUAGE_LABEL[f.language] ?? f.language} (${f.fileName})`).join(', ')}</dd>
              </div>
            ) : null}
            <div>
              <dt>{t('doc.approvedBy')}</dt>
              <dd>
                {current.approvedByName ?? '–'} · {formatDate(current.approvedAt)}
              </dd>
            </div>
            <div>
              <dt>{t('doc.nextReview')}</dt>
              <dd>
                {formatDate(d.nextReviewDate)} ({t('doc.everyMonths', { n: d.reviewMonths })})
              </dd>
            </div>
            <div className="capa-facts__wide">
              <dt>{t('doc.changeNote')}</dt>
              <dd>{current.changeNote || '–'}</dd>
            </div>
          </dl>
          <div className="doc-actions">
            {en ? (
              <>
                <a className="btn btn--tint btn--sm" href={api.documentFileUrl(d.id, current.id, language)} target="_blank" rel="noreferrer">
                  {t('doc.open')}
                </a>
                <a className="link-button" href={api.documentFileUrl(d.id, current.id, 'en', true)} download={en.fileName}>
                  {t('doc.download')}
                </a>
              </>
            ) : null}
            {onReview ? (
              <Button variant="ghost" size="sm" icon="check" loading={reviewing} onClick={onReview}>
                {t('doc.recordReview')}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    </Card>
  );
}

function VersionsCard({ doc: d }: { doc: InstructionDocument }) {
  const t = useT();
  const api = useApi();
  const { language } = useI18n();
  return (
    <Card pad>
      <CardTitle action={<span className="caption">{t('doc.versionsHint')}</span>}>{t('doc.versions')}</CardTitle>
      <div className="table-wrap">
        <table className="table doc-versions">
          <caption className="sr-only">{t('doc.versions')}</caption>
          <thead>
            <tr>
              <th>{t('doc.rev')}</th>
              <th>{t('inspect.status')}</th>
              <th>{t('doc.changeNote')}</th>
              <th>{t('doc.uploaded')}</th>
              <th>{t('doc.approvedCol')}</th>
              <th>{t('doc.effective')}</th>
              <th>
                <span className="sr-only">{t('doc.open')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {d.revisions.map((r) => {
              const approvals = d.approvers.filter((a) => a.status === 'Approved').length;
              return (
                <tr key={r.id}>
                  <td data-label={t('doc.rev')}>
                    <strong>{r.revision}</strong>
                  </td>
                  <td data-label={t('inspect.status')}>
                    <Pill small tone={REVISION_TONE[r.status]}>
                      {revisionStatusLabel(t, r.status)}
                    </Pill>
                    {r.changeKind === 'Correction' ? <span className="caption"> {t('doc.change.short.Correction')}</span> : null}
                  </td>
                  <td data-label={t('doc.changeNote')} className="doc-versions__note">
                    {r.changeNote || <span className="muted">–</span>}
                  </td>
                  <td data-label={t('doc.uploaded')}>
                    {formatDate(r.createdAt)} · {r.createdByName}
                  </td>
                  <td data-label={t('doc.approvedCol')}>{r.approvedAt ? formatDate(r.approvedAt) : r.status === 'InReview' ? t('doc.approvalsOf', { n: approvals, total: 1 }) : '–'}</td>
                  <td data-label={t('doc.effective')}>
                    {r.effectiveAt ? formatDate(r.effectiveAt) : r.plannedEffective ? formatDate(r.plannedEffective) : '–'}
                    {r.supersededAt ? ` → ${formatDate(r.supersededAt)}` : ''}
                    {r.inspectionCount ? <span className="caption"> · {t('doc.usedBy', { n: r.inspectionCount })}</span> : null}
                  </td>
                  <td>
                    {r.files.length && d.can.canOpenOlder ? (
                      <a href={api.documentFileUrl(d.id, r.id, language)} target="_blank" rel="noreferrer" aria-label={t('doc.viewRev', { rev: r.revision })}>
                        {t('doc.view')}
                      </a>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/** Text changes between two revisions, from their change notes (no file diff). */
function CompareCard({ doc: d }: { doc: InstructionDocument }) {
  const t = useT();
  const ordered = [...d.revisions].sort((a, b) => a.sequence - b.sequence);
  const pending = d.revisions.find((r) => r.id === d.pendingRevisionId);
  const current = d.revisions.find((r) => r.id === d.currentRevisionId);
  const defaultTo = pending ?? current ?? ordered[ordered.length - 1]!;
  const defaultFrom = ordered[ordered.indexOf(defaultTo) - 1] ?? ordered[0]!;
  const [fromId, setFromId] = useState(defaultFrom.id);
  const [toId, setToId] = useState(defaultTo.id);
  const from = ordered.find((r) => r.id === fromId) ?? defaultFrom;
  const to = ordered.find((r) => r.id === toId) ?? defaultTo;
  const between = ordered.filter((r) => r.sequence > from.sequence && r.sequence <= to.sequence);
  const options = ordered.map((r) => ({ value: r.id, label: `${t('doc.rev')} ${r.revision}` }));
  return (
    <Card pad id="doc-compare">
      <CardTitle>{t('doc.compareTitle', { from: from.revision, to: to.revision })}</CardTitle>
      <div className="doc-compare__pick">
        <Select aria-label={t('doc.compareFrom')} options={options} value={from.id} onChange={(e) => setFromId(e.target.value)} />
        <span aria-hidden="true">→</span>
        <Select aria-label={t('doc.compareTo')} options={options} value={to.id} onChange={(e) => setToId(e.target.value)} />
      </div>
      {between.length === 0 ? (
        <p className="muted">{t('doc.compareNone')}</p>
      ) : (
        <ul className="doc-changes">
          {between.map((r) => (
            <li key={r.id}>
              <strong>
                {t('doc.rev')} {r.revision}
              </strong>{' '}
              <span className="caption">
                {t(`doc.change.short.${r.changeKind}` as MessageKey)} · {revisionStatusLabel(t, r.status)}
              </span>
              <p>{r.changeNote || '–'}</p>
            </li>
          ))}
        </ul>
      )}
      {from.pageCount && to.pageCount && from.pageCount !== to.pageCount ? <p className="secondary">{t('doc.comparePages', { from: from.pageCount, to: to.pageCount })}</p> : null}
      <p className="caption">{t('doc.compareHint')}</p>
    </Card>
  );
}

function ApprovalsCard({ doc: d, revision }: { doc: InstructionDocument; revision: DocumentRevision }) {
  const t = useT();
  const site = d.siteCode === 'Group' ? t('doc.group') : d.siteCode;
  return (
    <Card pad>
      <CardTitle>{t('doc.approvalsFor', { rev: revision.revision })}</CardTitle>
      <p className="caption">{t('doc.approvalRule', { site })}</p>
      {d.approvers.length === 0 ? (
        <p className="muted">{revision.status === 'Draft' ? t('doc.notSentYet') : t('doc.noApprover')}</p>
      ) : (
        <ul className="doc-people">
          {d.approvers.map((a) => (
            <li key={a.userId}>
              <Avatar initials={a.name.split(' ').map((x) => x[0]).join('').slice(0, 2)} />
              <span className="doc-people__who">
                <strong>{a.name}</strong>
                <span className="caption">{a.jobTitle ?? ''}</span>
                {a.comment ? <span className="caption">“{a.comment}”</span> : null}
              </span>
              <Pill small tone={a.status === 'Approved' ? 'green' : a.status === 'Returned' ? 'red' : 'amber'}>
                {a.status === 'Waiting' ? t('doc.waiting') : t(`doc.approver.${a.status}` as MessageKey, { date: formatDate(a.at) })}
              </Pill>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function LinksCard({ doc: d, onEdit }: { doc: InstructionDocument; onEdit?: () => void }) {
  const t = useT();
  const text = useText();
  const { inspectionTypes } = useLookups();
  const groups = (['ProductType', 'InspectionType', 'Item'] as const).map((target) => ({ target, links: d.links.filter((l) => l.target === target) }));
  const typeNames = new Set(d.links.filter((l) => l.target !== 'InspectionType').flatMap((l) => l.inspectionTypeIds));
  return (
    <Card pad>
      <CardTitle
        action={
          onEdit ? (
            <Button variant="ghost" size="sm" onClick={onEdit}>
              {t('doc.editLinks')}
            </Button>
          ) : null
        }
      >
        {t('doc.linkedTo')}
      </CardTitle>
      {d.links.length === 0 ? <p className="muted">{t('doc.noLinks')}</p> : null}
      {groups
        .filter((g) => g.links.length || (g.target === 'Item' && d.itemsViaProductTypes))
        .map((g) => (
          <div key={g.target} className="doc-group">
            <span className="doc-group__label">{t(`doc.targets.${g.target}` as MessageKey)}</span>
            <span className="doc-chips">
              {g.links.map((l) => (
                <span key={l.id} className={`doc-chip${l.hidden ? ' doc-chip--hidden' : ''}`} title={l.hidden ? t('doc.hiddenOnItem') : undefined}>
                  {l.target === 'Item' ? l.code : l.label}
                  {l.hidden ? ` (${t('doc.hidden')})` : ''}
                </span>
              ))}
              {g.target === 'Item' && d.itemsViaProductTypes ? <span className="doc-chip doc-chip--soft">{t('doc.viaProductType', { n: d.itemsViaProductTypes })}</span> : null}
            </span>
          </div>
        ))}
      {typeNames.size ? (
        <div className="doc-group">
          <span className="doc-group__label">{t('doc.forTypes')}</span>
          <span className="doc-chips">
            {[...typeNames].map((x) => (
              <span key={x} className="doc-chip">
                {text(inspectionTypes.find((y) => y.id === x)?.name) || '?'}
              </span>
            ))}
          </span>
        </div>
      ) : null}
      <div className="doc-group">
        <span className="doc-group__label">{t('common.sites')}</span>
        <span className="doc-chips">
          {(d.siteCodes.length ? d.siteCodes : [t('doc.allSites')]).map((c) => (
            <span key={c} className="doc-chip">
              {c}
            </span>
          ))}
        </span>
      </div>
      {d.checklistLinks.length ? (
        <div className="doc-group">
          <span className="doc-group__label">{t('doc.checklistItems')}</span>
          <p className="caption">
            {d.checklistLinks.map((c, i) => (
              <span key={`${c.templateId}-${i}`}>
                {i ? '; ' : ''}“{c.itemText}” ({c.templateName} v{c.templateVersion}) → {t('doc.page', { n: c.page })}
              </span>
            ))}
          </p>
        </div>
      ) : null}
    </Card>
  );
}

function ReadersCard({ doc: d, revision, onRemind, reminding, onExport }: { doc: InstructionDocument; revision: DocumentRevision; onRemind?: () => void; reminding: boolean; onExport: () => void }) {
  const t = useT();
  const waiting = d.readers.filter((r) => !r.read).length;
  return (
    <Card pad>
      <CardTitle action={<Pill small tone={waiting ? 'amber' : 'green'}>{t('doc.readOf', { n: d.readCount, total: d.readers.length })}</Pill>}>{t('doc.readBy', { rev: revision.revision })}</CardTitle>
      {d.readers.length ? <ReadBar read={d.readCount} total={d.readers.length} label={t('doc.readOf', { n: d.readCount, total: d.readers.length })} /> : <p className="muted">{t('doc.noReaders')}</p>}
      <ul className="doc-people">
        {d.readers.map((r) => (
          <li key={r.userId}>
            <Avatar initials={r.name.split(' ').map((x) => x[0]).join('').slice(0, 2)} />
            <span className="doc-people__who">
              <strong>{r.name}</strong>
              <span className="caption">
                {r.siteCodes}
                {r.productionUser ? ` · ${t('doc.production')}` : ''}
                {r.read ? ` · ${t('doc.readOn', { date: formatDate(r.readAt) })}${r.readRevision && r.readRevision !== revision.revision ? ` (${t('doc.rev')} ${r.readRevision})` : ''}` : r.newUser ? ` · ${t('doc.newUser')}` : r.readAt ? ` · ${t('doc.readOlder')}` : ''}
              </span>
            </span>
            <span className={`status-dot status-dot--${r.read ? 'green' : 'amber'}`}>{r.read ? t('doc.readYes') : t('doc.notYet')}</span>
          </li>
        ))}
      </ul>
      <div className="doc-actions">
        {onRemind ? (
          <Button variant="secondary" size="sm" icon="bell" loading={reminding} onClick={onRemind}>
            {t('doc.remind', { n: waiting })}
          </Button>
        ) : null}
        <Button variant="ghost" size="sm" icon="download" onClick={onExport}>
          {t('inspect.export')}
        </Button>
      </div>
    </Card>
  );
}

function DetailsCard({ doc: d, onEdit, onRetire }: { doc: InstructionDocument; onEdit?: () => void; onRetire?: () => void }) {
  const t = useT();
  return (
    <Card pad>
      <CardTitle
        action={
          onEdit ? (
            <Button variant="ghost" size="sm" icon="edit" onClick={onEdit}>
              {t('doc.edit')}
            </Button>
          ) : null
        }
      >
        {t('doc.details')}
      </CardTitle>
      <dl className="capa-facts doc-facts">
        <div>
          <dt>{t('doc.kind')}</dt>
          <dd>{kindLabel(t, d.kind)}</dd>
        </div>
        <div>
          <dt>{t('doc.readRule')}</dt>
          <dd>{d.requiresRead ? t('doc.readRequired') : t('doc.readNotRequired')}</dd>
        </div>
        <div>
          <dt>{t('doc.supplierAccess')}</dt>
          <dd>{d.shareWithSupplier ? t('doc.sharedYes') : t('doc.sharedNo')}</dd>
        </div>
        <div>
          <dt>{t('doc.reviewCycle')}</dt>
          <dd>
            {t('doc.everyMonths', { n: d.reviewMonths })}
            {d.nextReviewDate ? ` · ${t('doc.nextOn', { date: formatDate(d.nextReviewDate) })}` : ''}
          </dd>
        </div>
      </dl>
      {onRetire ? (
        <Button variant="ghost" size="sm" icon="archive" onClick={onRetire}>
          {t('doc.retire')}
        </Button>
      ) : null}
    </Card>
  );
}

function HistoryCard({ doc: d }: { doc: InstructionDocument }) {
  const t = useT();
  const me = useMe();
  return (
    <Card pad>
      <CardTitle action={permissions(me).canSeeSettings ? <Link to="/settings/audit" className="caption">{t('doc.openAudit')}</Link> : null}>{t('doc.history')}</CardTitle>
      <ul className="capa-history doc-history">
        {d.history.slice(0, 20).map((h, i) => (
          <li key={`${h.at}-${i}`}>
            <span className="capa-history__head">
              <strong>{h.action}</strong> · {h.userName}
            </span>
            <span className="capa-history__text">{h.text}</span>
            <span className="caption">{formatDateTime(h.at)}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
