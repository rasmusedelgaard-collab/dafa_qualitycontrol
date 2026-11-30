// Release 4 (P12): the defect photo gallery in the mock, with the same scope as PhotoGalleryService:
// internal users see the inspections of their sites, supplier users the inspections shared with their
// supplier and the defects they may see (without site codes).
import type { Api } from '../api';
import type { GalleryPhoto, GalleryQuery, Id } from '../types';
import { canSeeSite, MAX_PAGE_SIZE, type MockDb } from './db';
import { fail, type MockContext } from './mockApi';
import { sharedInspections } from './supplierPortal';
import type { MockInspection } from './inspections';

type GalleryApi = Pick<Api, 'getGallery' | 'getSupplierGallery'>;

/** Start of the day after `to` (the "to" date is included), as an ISO string. */
const endOf = (to: string) => {
  const d = new Date(`${to}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString();
};

export function galleryPhotos(db: MockDb, inspections: MockInspection[], query: GalleryQuery, supplierId: Id | null) {
  const item = (query.itemNo ?? '').trim().toLowerCase();
  const from = query.from ? `${query.from}T00:00:00.000Z` : null;
  const to = query.to ? endOf(query.to) : null;
  const rows: GalleryPhoto[] = [];
  for (const i of inspections) {
    if (query.siteId && i.siteId !== query.siteId) continue;
    if (query.supplierId && i.supplierId !== query.supplierId) continue;
    if (query.productTypeId && i.productTypeId !== query.productTypeId) continue;
    if (item && !i.itemNo.toLowerCase().includes(item) && !i.itemName.toLowerCase().includes(item)) continue;
    for (const p of i.photos) {
      if (!p.defectId) continue;
      const d = i.defects.find((x) => x.id === p.defectId);
      if (!d) continue;
      if (supplierId && d.supplierId !== null && d.supplierId !== supplierId) continue;
      if (query.defectTypeId && d.defectTypeId !== query.defectTypeId) continue;
      if (query.severity && d.severity !== query.severity) continue;
      if (from && p.uploadedAt < from) continue;
      if (to && p.uploadedAt >= to) continue;
      rows.push({
        photoId: p.id,
        inspectionId: i.id,
        inspectionNumber: i.number,
        defectId: d.id,
        defectDescription: d.description,
        defectTypeId: d.defectTypeId,
        severity: d.severity,
        siteCode: supplierId ? null : (db.sites.find((s) => s.id === i.siteId)?.code ?? null),
        itemNo: i.itemNo,
        itemName: i.itemName,
        productTypeId: i.productTypeId,
        supplierId: i.supplierId,
        supplierName: i.supplierId ? (db.suppliers.find((s) => s.id === i.supplierId)?.name ?? null) : null,
        caption: p.caption,
        annotated: p.annotated,
        takenAt: p.uploadedAt,
      });
    }
  }
  rows.sort((a, b) => b.takenAt.localeCompare(a.takenAt) || a.photoId.localeCompare(b.photoId));
  const page = Math.max(1, query.page ?? 1);
  const pageSize = Math.min(Math.max(1, query.pageSize ?? 50), MAX_PAGE_SIZE);
  return { page, pageSize, total: rows.length, items: rows.slice((page - 1) * pageSize, page * pageSize) };
}

export function galleryApi(ctx: MockContext): GalleryApi {
  const { db } = ctx;
  return {
    getGallery: async (query = {}) => {
      const u = ctx.user();
      if (u.isExternal) fail(403, 'Forbidden', 'The gallery is for internal users here.');
      return galleryPhotos(db, db.inspections.filter((i) => canSeeSite(u, i.siteId)), query, null);
    },
    getSupplierGallery: async (query = {}) => {
      const u = ctx.user();
      if (!u.isExternal || !u.supplierId) fail(403, 'Forbidden', 'This is for supplier users only.');
      return galleryPhotos(db, sharedInspections(db, u.supplierId!), { ...query, siteId: undefined, supplierId: undefined }, u.supplierId);
    },
  };
}
