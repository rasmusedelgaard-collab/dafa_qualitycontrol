// Release 4 (P05): specifications per product type in the mock, like SpecificationService.
import type { Api } from '../api';
import type { Id, InspectionSpec, ProductSpecifications, SpecCharacteristic, SpecKey, TemplateContent } from '../types';
import { nowIso, type MockDb } from './db';
import { fail, invalid, type MockContext } from './mockApi';
import { PRODUCT_TYPE_IDS } from './seedReference';

export interface MockSpec {
  characteristics: SpecCharacteristic[];
  revision: number;
  updatedAt: string | null;
  updatedById: Id | null;
}

export const MAX_CHARACTERISTICS = 100;
const KEY = /^[A-Z0-9][A-Z0-9_-]{0,31}$/;

const c = (key: string, name: string, nominal: number, lower: number, upper: number, unit: string, ctq = false, drawingRef: string | null = null): SpecCharacteristic => ({ key, name, nominal, lower, upper, unit, criticalToQuality: ctq, drawingRef });

/** Like QualitySeed.SeedDemoSpecificationsAsync. */
export function seedSpecs(updatedById: Id): Record<Id, MockSpec> {
  const at = new Date(Date.now() - 20 * 86400000).toISOString();
  return {
    [PRODUCT_TYPE_IDS.PROFILE]: {
      characteristics: [c('WIDTH', 'Width', 12, 11.7, 12.3, 'mm', false, 'DWG-P-1042 rev C'), c('HEIGHT', 'Height', 8, 7.8, 8.2, 'mm', false, 'DWG-P-1042 rev C'), c('WALL', 'Wall thickness', 2, 1.85, 2.15, 'mm', true, 'DWG-P-1042 rev C')],
      revision: 1,
      updatedAt: at,
      updatedById,
    },
    [PRODUCT_TYPE_IDS.TAPE]: {
      characteristics: [c('WIDTH', 'Width', 19, 18.5, 19.5, 'mm'), c('WALL', 'Thickness', 3, 2.8, 3.2, 'mm', true)],
      revision: 1,
      updatedAt: at,
      updatedById,
    },
  };
}

/**
 * Copies the product type's limits into the bound measurements (SpecificationService.Apply).
 * Returns the revision used, or null when nothing was taken over.
 */
export function applySpecifications(db: MockDb, content: TemplateContent, productTypeId: Id | null): InspectionSpec | null {
  const type = db.productTypes.find((p) => p.id === productTypeId);
  const spec = productTypeId ? db.specs[productTypeId] : undefined;
  if (!type || !spec || spec.characteristics.length === 0) return null;
  let applied = false;
  for (const item of content.sections.flatMap((s) => s.items)) {
    const ch = item.type === 'Measurement' && item.specKey?.trim() ? spec.characteristics.find((x) => x.key.toUpperCase() === item.specKey!.trim().toUpperCase()) : undefined;
    if (!ch) continue;
    item.min = ch.lower;
    item.max = ch.upper;
    item.nominal = ch.nominal;
    if (ch.unit?.trim()) item.unit = ch.unit;
    if (ch.criticalToQuality) item.severity = 'Critical';
    item.spec = { productTypeCode: type.code, revision: spec.revision, characteristic: ch.name, criticalToQuality: ch.criticalToQuality, drawingRef: ch.drawingRef };
    applied = true;
  }
  return applied ? { productTypeCode: type.code, revision: spec.revision, revisionDate: spec.updatedAt, copiedAt: nowIso() } : null;
}

type SpecApi = Pick<Api, 'getSpecifications' | 'saveSpecifications' | 'getSpecKeys'>;

export function specificationsApi(ctx: MockContext): SpecApi {
  const { db } = ctx;
  const dto = (id: Id): ProductSpecifications => {
    const type = db.productTypes.find((p) => p.id === id) ?? fail(404, 'Not found', 'Product type not found.');
    const s = db.specs[id];
    return {
      productTypeId: id,
      productTypeCode: type.code,
      revision: s?.revision ?? 0,
      updatedAt: s?.updatedAt ?? null,
      updatedByName: db.users.find((u) => u.id === s?.updatedById)?.name ?? null,
      characteristics: s?.characteristics ?? [],
    };
  };
  const internal = () => {
    if (ctx.user().isExternal) fail(403, 'Forbidden', 'Specifications are internal.');
  };
  return {
    getSpecifications: async (id) => {
      internal();
      return dto(id);
    },
    saveSpecifications: async (id, input) => {
      const u = ctx.requireRole('Admin');
      const current = dto(id);
      if (input.revision !== current.revision) fail(409, 'Conflict', 'Someone else changed this specification. Reload to see the latest revision.');
      const rows = input.characteristics ?? [];
      if (rows.length > MAX_CHARACTERISTICS) invalid('characteristics', `A specification can have at most ${MAX_CHARACTERISTICS} characteristics.`);
      const keys = new Set<string>();
      const clean = rows.map((r, n) => {
        const f = `characteristics.${n}`;
        const key = (r.key ?? '').trim().toUpperCase();
        if (!KEY.test(key)) invalid(`${f}.key`, 'Key: 1–32 letters, digits, - or _ (e.g. WIDTH).');
        if (keys.has(key)) invalid(`${f}.key`, 'Each key can be used once.');
        keys.add(key);
        if (!r.name?.trim()) invalid(`${f}.name`, 'Name is required.');
        if (r.lower === null && r.upper === null) invalid(`${f}.lower`, 'Give a lower or an upper limit.');
        if (r.lower !== null && r.upper !== null && r.lower > r.upper) invalid(`${f}.upper`, 'The upper limit must be at least the lower limit.');
        if ((r.unit ?? '').trim().length > 16) invalid(`${f}.unit`, 'Unit can be at most 16 characters.');
        return { key, name: r.name.trim(), nominal: r.nominal, lower: r.lower, upper: r.upper, unit: r.unit?.trim() || null, criticalToQuality: !!r.criticalToQuality, drawingRef: r.drawingRef?.trim() || null };
      });
      if (JSON.stringify(clean) !== JSON.stringify(current.characteristics)) {
        const revision = current.revision + 1;
        db.specs[id] = { characteristics: clean, revision, updatedAt: nowIso(), updatedById: u.id };
        const ctq = clean.filter((x) => x.criticalToQuality).length;
        ctx.audit('ProductType', id, 'Specification saved', `Specification of ${current.productTypeCode} saved as revision ${revision}: ${clean.length} characteristic(s)${ctq ? `, ${ctq} critical to quality` : ''}.`);
      }
      return dto(id);
    },
    getSpecKeys: async () => {
      internal();
      const keys = new Map<string, SpecKey>();
      for (const type of [...db.productTypes].sort((a, b) => a.sortOrder - b.sortOrder)) {
        for (const ch of db.specs[type.id]?.characteristics ?? []) {
          const k = keys.get(ch.key) ?? { key: ch.key, name: ch.name, unit: ch.unit, productTypeCodes: [] };
          k.productTypeCodes.push(type.code);
          keys.set(ch.key, k);
        }
      }
      return [...keys.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
    },
  };
}
