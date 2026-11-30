import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ApiError } from '../../api/api';
import type { AnswerOutcome, InspectionResult, SupplierAnswer, SupplierInspectionSummary, SupplierPhoto, TemplateItem } from '../../api/types';
import { qk, useApi } from '../../app/context';
import { Card, CardTitle, ChipSelect, EmptyState, ErrorState, Icon, Modal, Pager, Pill, SkeletonRows, Table, TextInput, usePaging, type Column } from '../../components';
import { useI18n, useT, useText, type MessageKey } from '../../i18n';
import { answerValue } from '../../lib/answerText';
import { formatDate, formatDateTime } from '../../lib/dates';
import { NotFound } from '../NotFound';
import { RESULT_TONE, SEVERITY_TONE } from '../inspect/labels';
import { SupplierCapaCards, SupplierInspectionCards } from './SupplierCards';
import { formatNumber } from '../../lib/displayFormat';
import { useUrlSearchText } from '../../lib/urlFilters';
import { useDebouncedValue } from '../../lib/useDebouncedValue';

const RESULTS: InspectionResult[] = ['Pass', 'ConditionalPass', 'Fail'];

/** The inspections DAFA shared with the supplier (newest first). */
export function SupplierInspectionList() {
  const api = useApi();
  const t = useT();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [q, setQ] = useUrlSearchText(params.get('q') ?? undefined);
  const [result, setResult] = useState<InspectionResult | ''>('');
  const search = useDebouncedValue(q.trim());
  const filters = { q: search || undefined, result: result || undefined };
  const paging = usePaging('supplier-inspections', JSON.stringify(filters));
  const query = { ...filters, page: paging.page, pageSize: paging.pageSize };
  const list = useQuery({ queryKey: qk.supplier('inspections', query), queryFn: () => api.getSupplierInspections(query) });
  const columns: Column<SupplierInspectionSummary>[] = [
    { key: 'number', header: t('inspect.number'), className: 'nowrap', render: (x) => <strong>{x.number}</strong> },
    { key: 'result', header: t('inspect.result'), render: (x) => (x.result === 'None' ? '–' : <Pill tone={RESULT_TONE[x.result]}>{t(`result.${x.result}` as MessageKey)}</Pill>) },
    { key: 'type', header: t('inspect.type'), render: (x) => x.inspectionTypeName || '–' },
    { key: 'order', header: t('inspect.order'), className: 'nowrap', render: (x) => x.orderNo || '–' },
    { key: 'item', header: t('inspect.item'), className: 'cell-wide', render: (x) => [x.itemNo, x.itemName].filter(Boolean).join(' ') || '–' },
    { key: 'defects', header: t('inspect.defects'), className: 'num', render: (x) => x.defectCount || '–' },
    { key: 'site', header: t('common.site'), render: (x) => x.siteName },
    { key: 'shared', header: t('portal.shared'), className: 'nowrap', render: (x) => formatDate(x.sharedAt) },
  ];

  return (
    <div className="page">
      <header className="page-head page-head--stack">
        <h1 className="h1">{t('nav.inspections')}</h1>
        <p className="secondary">{t('portal.inspectionsIntro')}</p>
      </header>
      <Card pad>
        <div className="toolbar">
          <TextInput type="search" className="toolbar__search" aria-label={t('common.search')} placeholder={t('common.search')} value={q} onChange={(e) => setQ(e.target.value)} />
          <ChipSelect allLabel={t('inspect.all')} label={t('inspect.result')} options={RESULTS.map((r) => ({ value: r, label: t(`result.${r}`) }))} value={result} onChange={(v) => setResult(v as InspectionResult | '')} />
        </div>
        {list.isLoading ? (
          <SkeletonRows rows={5} label={t('common.loading')} />
        ) : list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : (list.data?.items.length ?? 0) === 0 ? (
          <EmptyState icon="clipboard" title={t('portal.inspectionsNone')} />
        ) : (
          <>
            <div className="hide-phone">
              <Table caption={t('nav.inspections')} columns={columns} rows={list.data!.items} rowKey={(x) => x.id} onRowClick={(x) => navigate(`/inspections/${x.id}`)} />
            </div>
            <SupplierInspectionCards className="show-phone" caption={t('nav.inspections')} rows={list.data!.items} />
            <Pager total={list.data!.total} paging={paging} label={t('nav.inspections')} />
          </>
        )}
      </Card>
    </div>
  );
}

const OUTCOME_TONE: Record<AnswerOutcome, 'green' | 'red' | 'gray'> = { Pass: 'green', Fail: 'red', NotApplicable: 'gray', None: 'gray' };

/** One shared inspection, read-only: result, checklist answers, defects, photos and escalated CAPAs. */
export function SupplierInspectionDetail() {
  const { id = '' } = useParams();
  const api = useApi();
  const t = useT();
  const text = useText();
  const query = useQuery({ queryKey: qk.supplier('inspection', id), queryFn: () => api.getSupplierInspection(id) });
  const [photo, setPhoto] = useState<SupplierPhoto | null>(null);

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
  const answers = new Map(i.answers.map((a) => [a.itemId, a]));
  const photosOf = (pred: (p: SupplierPhoto) => boolean) => i.photos.filter(pred);
  const general = photosOf((p) => !p.itemId && !p.defectId);
  const hidden = new Set(i.hiddenItemIds ?? []);

  return (
    <div className="page page--narrow">
      <header className="page-head page-head--stack">
        <Link to="/inspections" className="link-btn capa-back">
          <Icon name="chevronLeft" size={14} stroke={2.4} /> {t('nav.inspections')}
        </Link>
        <div className="run-head">
          <h1 className="h1">{i.number}</h1>
          {i.result !== 'None' ? <Pill tone={RESULT_TONE[i.result]}>{t(`result.${i.result}` as MessageKey)}</Pill> : null}
        </div>
        <p className="secondary">{[i.orderNo, [i.itemNo, i.itemName].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}</p>
        <p className="caption">
          {[i.inspectionTypeName, i.siteName, i.approvedAt ? t('portal.approvedAt', { date: formatDate(i.approvedAt) }) : null, t('portal.sharedAt', { date: formatDate(i.sharedAt) })].filter(Boolean).join(' · ')}
        </p>
      </header>

      <Card pad>
        <CardTitle>{t('inspect.result')}</CardTitle>
        <p className="secondary">{t('portal.lot', { lot: i.lotSize, sample: i.sampleSize })}</p>
        {i.score ? (
          <p className="secondary">
            {t('inspect.score')}: <strong>{formatNumber(i.score.percent, 1)} %</strong>
            {i.score.passPercent !== null ? ` · ${t('inspect.scorePass', { pass: formatNumber(i.score.passPercent, 1) })}` : ''}
          </p>
        ) : null}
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
      </Card>

      {i.capas.length > 0 ? (
        <Card pad>
          <CardTitle>{t('portal.capasOnInspection')}</CardTitle>
          <SupplierCapaCards caption={t('portal.capasOnInspection')} rows={i.capas} />
        </Card>
      ) : null}

      <Card pad>
        <CardTitle>{t('inspect.defects')}</CardTitle>
        {i.defects.length === 0 ? (
          <p className="muted">{t('defect.none')}</p>
        ) : (
          <ul className="capa-action-list">
            {i.defects.map((d) => (
              <li key={d.id} className="capa-action">
                <div className="capa-action__body">
                  <p className="capa-action__text">
                    <Pill small tone={SEVERITY_TONE[d.severity]}>
                      {t(`severity.${d.severity}` as MessageKey)}
                    </Pill>{' '}
                    {d.defectTypeName && d.defectTypeName !== d.description ? `${d.defectTypeName}: ${d.description}` : d.description}
                  </p>
                  <p className="caption">
                    {t('defect.quantity')}: {formatNumber(d.quantity, 2)} · {t('defect.disposition')}: {t(`disposition.${d.disposition}` as MessageKey)}
                  </p>
                  <Thumbs photos={photosOf((p) => p.defectId === d.id)} onOpen={setPhoto} inspectionId={i.id} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {i.content.sections
        .filter((section) => section.items.some((item) => !hidden.has(item.id)))
        .map((section) => (
        <Card pad key={section.id} className="run-section">
          <CardTitle>{text(section.title)}</CardTitle>
          <ol className="run-items">
            {section.items.filter((item) => !hidden.has(item.id)).map((item) => (
              <AnswerRow key={item.id} item={item} answer={answers.get(item.id)} photos={photosOf((p) => p.itemId === item.id && !p.defectId)} inspectionId={i.id} onOpen={setPhoto} />
            ))}
          </ol>
        </Card>
      ))}

      {general.length > 0 ? (
        <Card pad>
          <CardTitle>{t('portal.photos')}</CardTitle>
          <Thumbs photos={general} onOpen={setPhoto} inspectionId={i.id} />
        </Card>
      ) : null}

      {photo ? (
        <Modal title={photo.caption || t('inspect.photo')} subtitle={formatDateTime(photo.uploadedAt)} onClose={() => setPhoto(null)} wide>
          <img className="photo-viewer__img" src={api.supplierPhotoUrl(i.id, photo.id, photo.annotated)} alt={photo.caption ?? t('inspect.photo')} />
        </Modal>
      ) : null}
    </div>
  );
}

function Thumbs({ photos, onOpen, inspectionId }: { photos: SupplierPhoto[]; onOpen: (p: SupplierPhoto) => void; inspectionId: string }) {
  const api = useApi();
  const t = useT();
  if (photos.length === 0) return null;
  return (
    <div className="photo-strip">
      {photos.map((p) => (
        <button key={p.id} type="button" className="photo-strip__thumb" onClick={() => onOpen(p)} aria-label={`${t('inspect.photo')} ${formatDateTime(p.uploadedAt)}`}>
          <img src={api.supplierPhotoUrl(inspectionId, p.id, p.annotated)} alt="" loading="lazy" />
        </button>
      ))}
    </div>
  );
}

function AnswerRow({ item, answer, photos, inspectionId, onOpen }: { item: TemplateItem; answer: SupplierAnswer | undefined; photos: SupplierPhoto[]; inspectionId: string; onOpen: (p: SupplierPhoto) => void }) {
  const t = useT();
  const text = useText();
  const outcome = answer?.outcome ?? 'None';
  const { language } = useI18n();
  const value = answerValue(item, answer ?? null, language);
  return (
    <li className={`run-item${outcome === 'Fail' ? ' run-item--fail' : outcome === 'Pass' ? ' run-item--pass' : ''}`}>
      <div className="run-item__head">
        <span className="run-item__text">{text(item.text)}</span>
        <Pill small tone={OUTCOME_TONE[outcome]}>
          {outcome === 'Pass' ? t('inspect.pass') : outcome === 'Fail' ? t('inspect.fail') : outcome === 'NotApplicable' ? t('inspect.na') : '–'}
        </Pill>
      </div>
      {value ? <p className="secondary">{value}</p> : null}
      {item.type === 'Measurement' || item.type === 'Number' || item.type === 'Counter' ? (
        item.min !== null || item.max !== null ? (
          <p className="caption">
            {t('inspect.limits')}: {[item.min ?? '–', item.max ?? '–'].join(' – ')} {item.unit ?? ''}
          </p>
        ) : null
      ) : null}
      {answer?.comment ? <p className="caption">“{answer.comment}”</p> : null}
      <Thumbs photos={photos} onOpen={onOpen} inspectionId={inspectionId} />
    </li>
  );
}


