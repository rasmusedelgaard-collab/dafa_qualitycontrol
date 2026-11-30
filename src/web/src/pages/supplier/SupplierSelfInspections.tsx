import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '../../api/api';
import { SELF_INSPECTION_STATUSES, type AnswerInput, type SelfInspection, type SelfInspectionListItem } from '../../api/types';
import { qk, useApi, useMe } from '../../app/context';
import { Button, Card, CardTitle, ChipSelect, EmptyState, ErrorState, Field, Icon, Modal, Pager, SkeletonRows, Table, Textarea, TextInput, usePaging, useToast, type Column } from '../../components';
import { useI18n, useT, type MessageKey } from '../../i18n';
import { formatDate, formatDateTime } from '../../lib/dates';
import { formatNumber } from '../../lib/displayFormat';
import { fieldErrors, isConflict } from '../../lib/errors';
import { SELF_OPEN } from '../records/labels';
import { SelfChecklist } from '../records/SelfChecklist';
import { SelfCards, SelfPills } from '../records/SelfInspections';

/** Supplier portal: the self-inspections DAFA asked this supplier to do before shipment. */
export function SupplierSelfInspectionList() {
  const api = useApi();
  const t = useT();
  const navigate = useNavigate();
  const [status, setStatus] = useState<string | undefined>(SELF_OPEN);
  const paging = usePaging('supplier-self', status ?? '');
  const list = useQuery({ queryKey: qk.supplier('self', status, paging.page, paging.pageSize), queryFn: () => api.getSupplierSelfInspections({ status, page: paging.page, pageSize: paging.pageSize }) });
  const statusOpts = [{ value: SELF_OPEN, label: t('self.openFilter') }, ...SELF_INSPECTION_STATUSES.map((s) => ({ value: s, label: t(`self.status.${s}` as MessageKey) }))];
  const columns: Column<SelfInspectionListItem>[] = [
    { key: 'number', header: t('inspect.number'), className: 'nowrap', render: (x) => <strong>{x.number}</strong> },
    { key: 'item', header: t('inspect.item'), className: 'cell-wide', render: (x) => [x.itemNo, x.itemName].filter(Boolean).join(' ') },
    { key: 'order', header: t('inspect.order'), className: 'nowrap', render: (x) => x.orderNo },
    { key: 'qty', header: t('self.quantity'), className: 'num nowrap', render: (x) => `${formatNumber(x.quantity, 2)} ${x.unit}` },
    { key: 'status', header: t('inspect.status'), render: (x) => <SelfPills small s={x} showRelief={false} /> },
    { key: 'due', header: t('capa.dueDate'), className: 'nowrap', render: (x) => formatDate(x.dueDate) },
    { key: 'site', header: t('self.deliverTo'), className: 'nowrap', render: (x) => x.siteCode },
  ];
  return (
    <div className="page">
      <header className="page-head page-head--stack">
        <h1 className="h1">{t('nav.selfInspections')}</h1>
        <p className="secondary">{t('self.supplierIntro')}</p>
      </header>
      <Card pad>
        <div className="toolbar">
          <ChipSelect allLabel={t('inspect.all')} label={t('inspect.status')} options={statusOpts} value={status} onChange={(v) => setStatus(v || undefined)} />
        </div>
        {list.isLoading ? (
          <SkeletonRows rows={4} label={t('common.loading')} />
        ) : list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : (list.data?.items.length ?? 0) === 0 ? (
          <EmptyState icon="clipboard" title={t('self.supplierNone')} />
        ) : (
          <>
            <div className="hide-phone">
              <Table caption={t('nav.selfInspections')} columns={columns} rows={list.data!.items} rowKey={(x) => x.id} onRowClick={(x) => navigate(`/self-inspections/${x.id}`)} />
            </div>
            <SelfCards className="show-phone" caption={t('nav.selfInspections')} rows={list.data!.items} showSupplier={false} />
            <Pager total={list.data!.total} paging={paging} label={t('nav.selfInspections')} />
          </>
        )}
      </Card>
    </div>
  );
}

/** The supplier performs the checklist: answers, photos and the documents DAFA shares; then submits. */
export function SupplierSelfInspectionDetail() {
  const { id = '' } = useParams();
  const api = useApi();
  const t = useT();
  const { language } = useI18n();
  const toast = useToast();
  const client = useQueryClient();
  const key = qk.supplier('self', id);
  const query = useQuery({ queryKey: key, queryFn: () => api.getSupplierSelfInspection(id) });
  const [submitting, setSubmitting] = useState(false);
  const put = (next: SelfInspection) => {
    client.setQueryData(key, next);
    void client.invalidateQueries({ queryKey: qk.supplier('self'), predicate: (q) => q.queryKey[2] !== id });
    void client.invalidateQueries({ queryKey: qk.supplier('summary') });
  };
  const answer = useMutation({
    mutationFn: (v: { itemId: string; patch: AnswerInput }) => api.answerSelfInspection(id, v.itemId, v.patch),
    onSuccess: put,
    onError: (e) => toast.error(e),
  });

  if (query.isLoading) {
    return (
      <div className="page capa-page">
        <SkeletonRows rows={8} label={t('common.loading')} />
      </div>
    );
  }
  if (query.error instanceof ApiError && query.error.status === 404) {
    return (
      <div className="page">
        <Card pad>
          <EmptyState icon="clipboard" title={t('self.notFound')} />
        </Card>
      </div>
    );
  }
  if (query.isError || !query.data) {
    return (
      <div className="page capa-page">
        <ErrorState onRetry={() => void query.refetch()} />
      </div>
    );
  }
  const s = query.data;
  const editable = s.can.canAnswer;
  return (
    <div className="page capa-page">
      <header className="page-head page-head--stack">
        <Link to="/self-inspections" className="link-btn capa-back">
          <Icon name="chevronLeft" size={14} stroke={2.4} /> {t('nav.selfInspections')}
        </Link>
        <div className="run-head">
          <h1 className="h1">{s.number}</h1>
          <SelfPills s={s} showRelief={false} />
        </div>
        <p className="capa-title">{[s.itemNo, s.itemName].filter(Boolean).join(' ')}</p>
        <p className="caption">
          {t('inspect.order')} {s.orderNo} · {formatNumber(s.quantity, 2)} {s.unit} · {t('self.deliverTo')} {s.siteName} · {t('capa.due')} {formatDate(s.dueDate)}
        </p>
      </header>

      {s.returnComment && editable ? (
        <Card pad tone="tint" className="run-banner run-banner--amber">
          <CardTitle>{t('self.returnedBanner')}</CardTitle>
          <p className="capa-text">{s.returnComment}</p>
        </Card>
      ) : null}
      {s.status === 'Submitted' ? (
        <Card pad tone="tint" className="run-banner capa-banner--amber">
          <CardTitle>{t('self.submittedBanner')}</CardTitle>
          <p>{t('self.submittedText', { time: formatDateTime(s.submittedAt) })}</p>
        </Card>
      ) : null}
      {s.status === 'Accepted' || s.status === 'Rejected' ? (
        <Card pad tone="tint" className={`run-banner ${s.status === 'Accepted' ? 'capa-banner--green' : 'run-banner--red'}`}>
          <CardTitle>{s.status === 'Accepted' ? t('self.acceptedBanner') : t('self.rejectedBanner')}</CardTitle>
          {s.reviewComment ? <p className="capa-text">{s.reviewComment}</p> : null}
          <p className="caption">{formatDateTime(s.reviewedAt)}</p>
        </Card>
      ) : null}

      <div className="capa-layout">
        <div className="capa-main">
          {s.instructions ? (
            <Card pad>
              <CardTitle>{t('self.instructions')}</CardTitle>
              <p className="capa-text">{s.instructions}</p>
            </Card>
          ) : null}
          <SelfChecklist
            s={s}
            editable={editable}
            onSave={(itemId, patch) => answer.mutate({ itemId, patch })}
            photos={{ url: (p) => api.supplierSelfInspectionPhotoUrl(s.id, p), onAdd: (file, itemId) => api.addSelfInspectionPhoto(s.id, file, itemId), onDelete: (p) => api.deleteSelfInspectionPhoto(s.id, p), onDone: put }}
          />
          {editable && s.missing.length > 0 ? (
            <Card pad className="run-missing">
              <CardTitle>{t('inspect.notReady')}</CardTitle>
              <ul>
                {s.missing.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
        <div className="capa-side">
          <Card pad>
            <CardTitle>{t('self.documents')}</CardTitle>
            {s.documents.length === 0 ? (
              <p className="muted">{t('self.noDocuments')}</p>
            ) : (
              <ul className="flow-links">
                {s.documents.map((d) => (
                  <li key={d.id}>
                    <a href={api.supplierDocumentUrl(d.id, language)} target="_blank" rel="noreferrer">
                      {d.title}
                    </a>
                    <span className="caption">
                      {d.number} · {t('doc.rev')} {d.revision}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className="caption">
              <Link to="/documents">{t('self.allDocuments')}</Link>
            </p>
          </Card>
          <Card pad>
            <CardTitle>{t('self.lot')}</CardTitle>
            <dl className="capa-facts">
              <div>
                <dt>{t('self.checklist')}</dt>
                <dd>
                  {s.templateName} v{s.templateVersion}
                </dd>
              </div>
              {s.shipDate ? (
                <div>
                  <dt>{t('self.ships')}</dt>
                  <dd>{formatDate(s.shipDate)}</dd>
                </div>
              ) : null}
              {s.performedBy ? (
                <div>
                  <dt>{t('self.performedBy')}</dt>
                  <dd>{s.performedBy}</dd>
                </div>
              ) : null}
            </dl>
            {s.supplierComment ? <p className="capa-text">{s.supplierComment}</p> : null}
          </Card>
        </div>
      </div>

      {s.can.canSubmit ? (
        <div className="sticky-actions capa-actions-bar">
          <Button block icon="send" disabled={s.missing.length > 0} onClick={() => setSubmitting(true)}>
            {t('self.submit')}
          </Button>
        </div>
      ) : null}
      {submitting ? <SubmitDialog s={s} onDone={(x) => (setSubmitting(false), put(x))} onConflict={() => (setSubmitting(false), void query.refetch())} onClose={() => setSubmitting(false)} /> : null}
    </div>
  );
}

function SubmitDialog({ s, onDone, onConflict, onClose }: { s: SelfInspection; onDone: (x: SelfInspection) => void; onConflict: () => void; onClose: () => void }) {
  const api = useApi();
  const me = useMe();
  const t = useT();
  const toast = useToast();
  const [performedBy, setPerformedBy] = useState(s.performedBy ?? me.name);
  const [comment, setComment] = useState(s.supplierComment ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const submit = useMutation({
    mutationFn: () => api.submitSelfInspection(s.id, { version: s.version, performedBy: performedBy.trim(), comment: comment.trim() || null }),
    onSuccess: onDone,
    onError: (e) => {
      if (isConflict(e)) return onConflict();
      const fields = fieldErrors(e);
      setErrors(fields);
      if (Object.keys(fields).length === 0) toast.error(e);
    },
  });
  return (
    <Modal
      title={t('self.submit')}
      subtitle={`${s.number} · ${s.orderNo}`}
      onClose={onClose}
      onSubmit={() => submit.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" icon="send" loading={submit.isPending}>
            {t('self.submit')}
          </Button>
        </>
      }
    >
      <p className="secondary">{t('self.submitText')}</p>
      <Field label={t('self.performedBy')} error={errors.performedBy}>
        {(p) => <TextInput {...p} value={performedBy} onChange={(e) => setPerformedBy(e.target.value)} maxLength={200} />}
      </Field>
      <Field label={t('self.supplierComment')} error={errors.comment} optional>
        {(p) => <Textarea {...p} rows={3} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} />}
      </Field>
    </Modal>
  );
}
