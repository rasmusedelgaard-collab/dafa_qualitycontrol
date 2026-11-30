// Defects in the mock, with the same rules as DefectService (cost = hours × site rate + materials).
import type { Api } from '../api';
import type { Defect, DefectInput, DefectListItem, Disposition, Id, Severity } from '../types';
import { DISPOSITIONS, SEVERITIES } from '../types';
import { canSeeSite, MAX_PAGE_SIZE, newId, nowIso, type MockUser } from './db';
import { isEditable, result, toDto, type MockInspection } from './inspections';
import { fail, invalid, type MockContext } from './mockApi';
import { defectCost } from '../../lib/defects';

type DefectsApi = Pick<Api, 'addDefect' | 'updateDefect' | 'deleteDefect' | 'getDefects'>;

const seesAll = (u: MockUser) => !u.isExternal && (u.roles.includes('Admin') || u.roles.includes('Management'));

export function defectsApi(ctx: MockContext): DefectsApi {
  const { db } = ctx;
  const changeable = (id: Id) => {
    const u = ctx.user();
    if (u.isExternal) fail(403, 'Forbidden', 'Inspections are internal.');
    const i = db.inspections.find((x) => x.id === id);
    if (!i || !canSeeSite(u, i.siteId)) return fail(404, 'Not found', 'The inspection was not found.');
    const approving = i.status === 'Submitted' && (u.roles.includes('QcManager') || u.roles.includes('Admin'));
    if (!isEditable(i, u) && !approving) fail(403, 'Forbidden', 'The defects of this inspection cannot be changed now.');
    return { u, i };
  };
  const recompute = (i: MockInspection) => {
    const r = result(i);
    if (r !== i.computedResult) {
      i.computedResult = r;
      i.version = newId();
    }
  };

  const apply = (d: Defect, i: MockInspection, input: DefectInput, isNew: boolean) => {
    const type = input.defectTypeId ? db.defectCategories.flatMap((c) => c.types).find((t) => t.id === input.defectTypeId) : undefined;
    if (input.defectTypeId && (!type || (!type.isActive && d.defectTypeId !== type.id))) invalid('defectTypeId', 'Choose a defect type from the catalogue.');
    const item = input.itemId ? i.content.sections.flatMap((s) => s.items).find((x) => x.id === input.itemId) : undefined;
    if (input.itemId && !item) invalid('itemId', 'The checklist item was not found.');
    const description = (input.description ?? '').trim();
    if (!description && !type) invalid('description', 'Choose a defect type or describe the defect.');
    const severity: Severity = input.severity ?? type?.defaultSeverity ?? item?.severity ?? 'Major';
    if (!SEVERITIES.includes(severity)) invalid('severity', 'Severity must be Critical, Major or Minor.');
    const disposition: Disposition = input.disposition ?? 'Hold';
    if (!DISPOSITIONS.includes(disposition)) invalid('disposition', 'Choose a disposition.');
    const quantity = input.quantity ?? 1;
    if (!(quantity > 0)) invalid('quantity', 'Quantity must be more than 0.');
    if (input.hours != null && (input.hours < 0 || input.hours > 10_000)) invalid('hours', 'Hours must be between 0 and 10,000.');
    for (const f of ['materialQuantity', 'materialUnitPrice', 'materialAmount'] as const) if (input[f] != null && input[f]! < 0) invalid(f, 'Cannot be negative.');
    Object.assign(d, {
      defectTypeId: type?.id ?? null,
      itemId: item?.id ?? null,
      description: description || type!.name.en,
      severity,
      quantity,
      disposition,
      hours: input.hours ?? null,
      materialQuantity: input.materialQuantity ?? null,
      materialUnitPrice: input.materialUnitPrice ?? null,
      materialAmount: input.materialAmount ?? null,
      supplierId: input.supplierId ?? (isNew ? i.supplierId : d.supplierId),
    });
    d.costTotal = defectCost(d.hours, d.hourlyRate, d.materialQuantity, d.materialUnitPrice, d.materialAmount);
    const fx = d.currency === 'DKK' ? 1 : (db.fxRates.find((r) => r.currency === d.currency)?.rateToDkk ?? 0);
    d.costDkk = Math.round(d.costTotal * fx * 100) / 100;
  };

  return {
    addDefect: async (id, input) => {
      const { u, i } = changeable(id);
      const site = db.sites.find((s) => s.id === i.siteId)!;
      const d: Defect = {
        id: newId(),
        inspectionId: i.id,
        defectTypeId: null,
        supplierId: null,
        itemId: null,
        description: '',
        severity: 'Major',
        quantity: 1,
        disposition: 'Hold',
        hours: null,
        hourlyRate: site.hourlyRate,
        materialQuantity: null,
        materialUnitPrice: null,
        materialAmount: null,
        currency: site.currency,
        costTotal: 0,
        costDkk: 0,
        createdAt: nowIso(),
        createdByName: u.name,
      };
      apply(d, i, input, true);
      i.defects.push(d);
      ctx.audit('Inspection', i.id, 'Defect logged', `${d.severity} defect on ${i.number}: ${d.description}.`);
      recompute(i);
      return toDto(db, i, u);
    },
    updateDefect: async (id, defectId, input) => {
      const { u, i } = changeable(id);
      const d = i.defects.find((x) => x.id === defectId) ?? fail(404, 'Not found', 'The defect was not found.');
      apply(d, i, input, false);
      recompute(i);
      return toDto(db, i, u);
    },
    deleteDefect: async (id, defectId) => {
      const { u, i } = changeable(id);
      if (!i.defects.some((x) => x.id === defectId)) fail(404, 'Not found', 'The defect was not found.');
      i.defects = i.defects.filter((x) => x.id !== defectId);
      for (const p of i.photos) if (p.defectId === defectId) p.defectId = null;
      recompute(i);
      return toDto(db, i, u);
    },
    getDefects: async (query = {}) => {
      const u = ctx.user();
      if (u.isExternal) fail(403, 'Forbidden', 'Inspections are internal.');
      const q = query.q?.trim().toLowerCase() ?? '';
      const categoryOf = (typeId: Id | null) => (typeId ? db.defectCategories.find((c) => c.types.some((t) => t.id === typeId))?.id : undefined);
      const rows: DefectListItem[] = db.inspections
        .filter((i) => seesAll(u) || u.siteIds.includes(i.siteId))
        .filter((i) => !query.siteId || i.siteId === query.siteId)
        .filter((i) => (!query.inspectionTypeId || i.inspectionTypeId === query.inspectionTypeId) && (!query.productTypeId || i.productTypeId === query.productTypeId))
        // dateBasis 'completed': defects of approved inspections by approval time, as on the dashboards.
        .filter(
          (i) =>
            query.dateBasis !== 'completed' ||
            ((i.status === 'Approved' || i.status === 'Closed') && !!i.approvedAt && (!query.from || i.approvedAt.slice(0, 10) >= query.from) && (!query.to || i.approvedAt.slice(0, 10) <= query.to)),
        )
        .flatMap((i) =>
          i.defects.map((d) => ({
            id: d.id,
            inspectionId: i.id,
            inspectionNumber: i.number,
            inspectionStatus: i.status,
            siteId: i.siteId,
            siteCode: db.sites.find((s) => s.id === i.siteId)?.code ?? '',
            orderNo: i.orderNo,
            itemNo: i.itemNo,
            itemName: i.itemName,
            defectTypeId: d.defectTypeId,
            supplierId: d.supplierId,
            supplierName: db.suppliers.find((s) => s.id === d.supplierId)?.name ?? null,
            description: d.description,
            severity: d.severity,
            quantity: d.quantity,
            disposition: d.disposition,
            currency: d.currency,
            costTotal: d.costTotal,
            costDkk: d.costDkk,
            photoCount: i.photos.filter((p) => p.defectId === d.id).length,
            createdAt: d.createdAt,
            createdByName: d.createdByName,
          })),
        )
        .filter((d) => (!query.severity || d.severity === query.severity) && (!query.disposition || d.disposition === query.disposition))
        .filter((d) => (!query.defectTypeId || d.defectTypeId === query.defectTypeId) && (!query.supplierId || d.supplierId === query.supplierId))
        .filter((d) => !query.defectCategoryId || categoryOf(d.defectTypeId) === query.defectCategoryId)
        .filter((d) => query.dateBasis === 'completed' || ((!query.from || d.createdAt.slice(0, 10) >= query.from) && (!query.to || d.createdAt.slice(0, 10) <= query.to)))
        .filter((d) => !q || [d.description, d.inspectionNumber, d.orderNo, d.itemNo, d.itemName].some((v) => v.toLowerCase().includes(q)))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const page = Math.max(1, query.page ?? 1);
      const size = Math.min(MAX_PAGE_SIZE, Math.max(1, query.pageSize ?? 50));
      return {
        items: rows.slice((page - 1) * size, page * size),
        total: rows.length,
        page,
        pageSize: size,
        totalQuantity: rows.reduce((n, d) => n + d.quantity, 0),
        totalCostDkk: Math.round(rows.reduce((n, d) => n + d.costDkk, 0) * 100) / 100,
      };
    },
  };
}
