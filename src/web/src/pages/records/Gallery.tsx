import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { SEVERITIES, type GalleryPhoto, type GalleryQuery } from '../../api/types';
import { qk, useApi, useLookups, useMe, useSites } from '../../app/context';
import { Button, Card, ChipSelect, EmptyState, ErrorState, Modal, Pager, Pill, SkeletonRows, TextInput, usePaging } from '../../components';
import { useT, useText, type MessageKey } from '../../i18n';
import { formatDate, formatDateTime } from '../../lib/dates';
import { SEVERITY_TONE } from '../inspect/labels';
import { useDebouncedValue } from '../../lib/useDebouncedValue';

/**
 * Release 4 (P12): the photos of registered defects, newest first. Internal users see the
 * inspections of their sites; supplier users the inspections shared with them (their own defects).
 * Each photo leads to its inspection.
 */
export function Gallery() {
  const api = useApi();
  const me = useMe();
  const t = useT();
  const text = useText();
  const sites = useSites();
  const { suppliers, productTypes, defectCategories } = useLookups();
  const external = me.isExternal;
  const [params] = useSearchParams();
  const [filters, setFilters] = useState<GalleryQuery>(() => ({
    siteId: params.get('site') || undefined,
    supplierId: params.get('supplier') || undefined,
    productTypeId: params.get('productType') || undefined,
    defectTypeId: params.get('defectType') || undefined,
  }));
  const [item, setItem] = useState(params.get('item') ?? '');
  const [open, setOpen] = useState<GalleryPhoto | null>(null);
  const itemNo = useDebouncedValue(item.trim());
  const query: GalleryQuery = { ...filters, itemNo: itemNo || undefined };
  const paging = usePaging('gallery', JSON.stringify(query));
  const list = useQuery({
    queryKey: qk.gallery(external, query, paging.page, paging.pageSize),
    queryFn: () => (external ? api.getSupplierGallery({ ...query, page: paging.page, pageSize: paging.pageSize }) : api.getGallery({ ...query, page: paging.page, pageSize: paging.pageSize })),
  });
  const set = (patch: Partial<GalleryQuery>) => setFilters((f) => ({ ...f, ...patch }));
  const all = t('inspect.all');
  const url = (p: GalleryPhoto) => (external ? api.supplierPhotoUrl(p.inspectionId, p.photoId, p.annotated) : api.photoUrl(p.inspectionId, p.photoId, p.annotated));
  const defectName = (p: GalleryPhoto) => {
    const type = defectCategories.flatMap((c) => c.types).find((x) => x.id === p.defectTypeId);
    return type ? text(type.name) : p.defectDescription;
  };
  const filterCount = Object.values(query).filter(Boolean).length;

  return (
    <div className="page">
      <header className="page-head page-head--stack">
        <h1 className="h1">{t('nav.gallery')}</h1>
        <p className="secondary">{external ? t('gallery.supplierIntro') : t('gallery.intro')}</p>
      </header>
      <Card pad>
        <div className="toolbar">
          <TextInput type="search" className="toolbar__search" aria-label={t('inspect.item')} placeholder={t('gallery.itemHint')} value={item} onChange={(e) => setItem(e.target.value)} />
        </div>
        <div className="toolbar">
          {!external && sites.length > 1 ? <ChipSelect allLabel={all} label={t('common.site')} options={sites.map((s) => ({ value: s.id, label: s.code }))} value={filters.siteId} onChange={(v) => set({ siteId: v || undefined })} /> : null}
          {!external ? (
            <ChipSelect allLabel={all} label={t('defect.supplier')} options={suppliers.map((s) => ({ value: s.id, label: s.name, hint: s.number }))} value={filters.supplierId} onChange={(v) => set({ supplierId: v || undefined })} />
          ) : null}
          <ChipSelect allLabel={all} label={t('gallery.productType')} options={productTypes.filter((p) => p.isActive).map((p) => ({ value: p.id, label: text(p.name), hint: p.code }))} value={filters.productTypeId} onChange={(v) => set({ productTypeId: v || undefined })} />
          <ChipSelect
            allLabel={all}
            label={t('defect.type')}
            options={defectCategories.flatMap((c) => c.types.filter((x) => x.isActive).map((x) => ({ value: x.id, label: text(x.name), hint: x.code })))}
            value={filters.defectTypeId}
            onChange={(v) => set({ defectTypeId: v || undefined })}
          />
          <ChipSelect allLabel={all} label={t('defect.severity')} options={SEVERITIES.map((s) => ({ value: s, label: t(`severity.${s}` as MessageKey) }))} value={filters.severity} onChange={(v) => set({ severity: (v || undefined) as GalleryQuery['severity'] })} />
        </div>
        <div className="toolbar gallery-dates">
          <label className="gallery-date">
            <span className="caption">{t('gallery.from')}</span>
            <input type="date" className="input" value={filters.from ?? ''} max={filters.to} onChange={(e) => set({ from: e.target.value || undefined })} />
          </label>
          <label className="gallery-date">
            <span className="caption">{t('gallery.to')}</span>
            <input type="date" className="input" value={filters.to ?? ''} min={filters.from} onChange={(e) => set({ to: e.target.value || undefined })} />
          </label>
          {filterCount > 0 ? (
            <Button variant="ghost" size="sm" onClick={() => (setFilters({}), setItem(''))}>
              {t('gallery.clear')}
            </Button>
          ) : null}
        </div>
        {list.isLoading ? (
          <SkeletonRows rows={4} label={t('common.loading')} />
        ) : list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : (list.data?.items.length ?? 0) === 0 ? (
          <EmptyState icon="image" title={t('gallery.none')} />
        ) : (
          <>
            <p className="caption">{t('gallery.count', { n: list.data!.total })}</p>
            <ul className="gallery-grid" aria-label={t('nav.gallery')}>
              {list.data!.items.map((p) => (
                <li key={p.photoId}>
                  <button type="button" className="gallery-tile" onClick={() => setOpen(p)}>
                    <img src={url(p)} alt={p.caption ?? defectName(p)} loading="lazy" />
                    <span className="gallery-tile__text">
                      <span className="gallery-tile__top">
                        <strong>{p.inspectionNumber}</strong>
                        <Pill small tone={SEVERITY_TONE[p.severity]}>
                          {t(`severity.${p.severity}` as MessageKey)}
                        </Pill>
                      </span>
                      <span className="gallery-tile__defect">{defectName(p)}</span>
                      <span className="caption">{[p.itemNo, external ? null : p.supplierName, p.siteCode, formatDate(p.takenAt)].filter(Boolean).join(' · ')}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <Pager total={list.data!.total} paging={paging} label={t('nav.gallery')} />
          </>
        )}
      </Card>
      {open ? (
        <Modal
          wide
          title={defectName(open)}
          subtitle={`${open.inspectionNumber} · ${[open.itemNo, open.itemName].filter(Boolean).join(' ')}`}
          onClose={() => setOpen(null)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setOpen(null)}>
                {t('common.close')}
              </Button>
              <Link className="btn" to={`/inspections/${open.inspectionId}`}>
                {t('gallery.openInspection')}
              </Link>
            </>
          }
        >
          <img className="photo-viewer__img" src={url(open)} alt={open.caption ?? defectName(open)} />
          <p className="secondary">{open.defectDescription}</p>
          <p className="caption">{[open.supplierName, open.siteCode, formatDateTime(open.takenAt)].filter(Boolean).join(' · ')}</p>
        </Modal>
      ) : null}
    </div>
  );
}
