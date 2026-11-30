// Reference data endpoints of the mock (lookups and admin maintenance).
import type { Api } from '../api';
import type { Text } from '../types';
import { canSeeSite, newId } from './db';
import { invalid, type MockContext } from './mockApi';

function text(t: Text | undefined, field: string): Text {
  if (!t?.en?.trim()) invalid(`${field}.en`, 'Name (English) is required.');
  const clean = (v?: string | null) => (v && v.trim() ? v.trim() : null);
  return { en: t.en.trim(), da: clean(t.da), pl: clean(t.pl), it: clean(t.it) };
}

type ReferenceApi = Pick<Api, 'getLookups' | 'saveProductType' | 'saveInspectionType' | 'saveSupplier' | 'saveDefectCategory' | 'saveDefectType' | 'updateSite' | 'saveFxRates'>;

export function referenceApi(ctx: MockContext): ReferenceApi {
  const { db } = ctx;
  const admin = () => ctx.requireRole('Admin');
  return {
    getLookups: async () => {
      const u = ctx.user();
      return {
        sites: u.isExternal ? [] : db.sites.filter((s) => canSeeSite(u, s.id)),
        inspectionTypes: [...db.inspectionTypes].sort((a, b) => a.sortOrder - b.sortOrder),
        productTypes: [...db.productTypes].sort((a, b) => a.sortOrder - b.sortOrder),
        suppliers: u.isExternal ? db.suppliers.filter((s) => s.id === u.supplierId) : [...db.suppliers].sort((a, b) => a.name.localeCompare(b.name)),
        defectCategories: db.defectCategories,
        fxRates: u.isExternal ? [] : db.fxRates,
        users: u.isExternal ? [] : db.users.filter((x) => x.active && !x.isExternal).map((x) => ({ id: x.id, name: x.name, initials: x.initials, roles: x.roles, siteIds: x.siteIds })),
      };
    },
    saveProductType: async (id, input) => {
      admin();
      if (!input.code?.trim()) invalid('code', 'Code is required.');
      const name = text(input.name, 'name');
      const code = input.code.trim().toUpperCase();
      if (db.productTypes.some((p) => p.code === code && p.id !== id)) invalid('code', 'Another product type already uses this code.');
      let row = db.productTypes.find((p) => p.id === id);
      if (!row) {
        row = { id: newId(), code, name, isActive: true, sortOrder: 0 };
        db.productTypes.push(row);
      }
      Object.assign(row, { code, name, isActive: input.isActive, sortOrder: input.sortOrder });
      ctx.audit('ProductType', row.id, id ? 'Updated' : 'Created', `${code} ${name.en}`);
      return row;
    },
    saveInspectionType: async (id, input) => {
      admin();
      const name = text(input.name, 'name');
      let row = db.inspectionTypes.find((t) => t.id === id);
      if (!row) {
        if (!input.code?.trim()) invalid('code', 'Code is required.');
        if (db.inspectionTypes.some((t) => t.code === input.code.trim())) invalid('code', 'Another inspection type already uses this code.');
        row = { id: newId(), code: input.code.trim(), name, isSystem: false, requiresApproval: true, orderKind: 'Production', isActive: true, sortOrder: 0 };
        db.inspectionTypes.push(row);
      }
      Object.assign(row, { name, requiresApproval: input.requiresApproval, orderKind: input.orderKind, isActive: row.isSystem || input.isActive, sortOrder: input.sortOrder });
      ctx.audit('InspectionType', row.id, id ? 'Updated' : 'Created', name.en);
      return row;
    },
    saveSupplier: async (id, input) => {
      admin();
      if (!input.number?.trim()) invalid('number', 'Supplier number is required.');
      if (!input.name?.trim()) invalid('name', 'Name is required.');
      if (input.email && !input.email.includes('@')) invalid('email', 'Enter a valid e-mail address.');
      if (db.suppliers.some((s) => s.number === input.number.trim() && s.id !== id)) invalid('number', 'Another supplier already uses this number.');
      let row = db.suppliers.find((s) => s.id === id);
      if (!row) {
        row = { id: newId(), number: '', name: '', email: null, country: null, responsibleUserId: null, responsibleName: null, isActive: true };
        db.suppliers.push(row);
      }
      const responsible = db.users.find((u) => u.id === input.responsibleUserId);
      Object.assign(row, {
        number: input.number.trim(),
        name: input.name.trim(),
        email: input.email?.trim() || null,
        country: input.country?.trim() || null,
        responsibleUserId: responsible?.id ?? null,
        responsibleName: responsible?.name ?? null,
        isActive: input.isActive,
      });
      ctx.audit('Supplier', row.id, id ? 'Updated' : 'Created', `${row.number} ${row.name}`);
      return row;
    },
    saveDefectCategory: async (id, input) => {
      admin();
      const name = text(input.name, 'name');
      let row = db.defectCategories.find((c) => c.id === id);
      if (!row) {
        row = { id: newId(), name, isActive: true, sortOrder: 0, types: [] };
        db.defectCategories.push(row);
      }
      Object.assign(row, { name, isActive: input.isActive, sortOrder: input.sortOrder });
      ctx.audit('DefectCategory', row.id, id ? 'Updated' : 'Created', name.en);
      return row;
    },
    saveDefectType: async (id, input) => {
      admin();
      if (!input.code?.trim()) invalid('code', 'Code is required.');
      const name = text(input.name, 'name');
      const category = db.defectCategories.find((c) => c.id === input.categoryId);
      if (!category) return invalid('categoryId', 'Choose a category.');
      const code = input.code.trim().toUpperCase();
      const all = db.defectCategories.flatMap((c) => c.types);
      if (all.some((t) => t.code === code && t.id !== id)) invalid('code', 'Another defect type already uses this code.');
      let row = all.find((t) => t.id === id);
      if (row && row.categoryId !== category.id) {
        const old = db.defectCategories.find((c) => c.id === row!.categoryId);
        if (old) old.types = old.types.filter((t) => t.id !== row!.id);
        category.types.push(row);
      }
      if (!row) {
        row = { id: newId(), categoryId: category.id, code, name, defaultSeverity: 'Major', isActive: true, sortOrder: 0 };
        category.types.push(row);
      }
      Object.assign(row, { categoryId: category.id, code, name, defaultSeverity: input.defaultSeverity, isActive: input.isActive, sortOrder: input.sortOrder });
      ctx.audit('DefectType', row.id, id ? 'Updated' : 'Created', `${code} ${name.en}`);
      return row;
    },
    updateSite: async (id, input) => {
      admin();
      if (!input.name?.trim()) invalid('name', 'Name is required.');
      if (!/^[A-Za-z]{3}$/.test(input.currency ?? '')) invalid('currency', 'Currency must be a 3-letter code.');
      if (!(input.hourlyRate >= 0)) invalid('hourlyRate', 'Hourly rate cannot be negative.');
      const site = db.sites.find((s) => s.id === id);
      if (!site) return invalid('id', 'Site not found.');
      const before = { ...site };
      Object.assign(site, { name: input.name.trim(), legalEntity: input.legalEntity.trim(), currency: input.currency.toUpperCase(), hourlyRate: input.hourlyRate, isActive: input.isActive });
      // Before/after of the changed fields, as AppDbContext.Audit.cs records them.
      const fields: [string, string, string][] = [
        ['Name', before.name, site.name],
        ['Legal entity', before.legalEntity, site.legalEntity],
        ['Currency', before.currency, site.currency],
        ['Hourly rate', String(before.hourlyRate), String(site.hourlyRate)],
        ['Is active', before.isActive ? 'Yes' : 'No', site.isActive ? 'Yes' : 'No'],
      ];
      const changes = fields.filter(([, b, a]) => b !== a).map(([field, b, a]) => ({ field, before: b, after: a }));
      ctx.audit('Site', site.id, 'Updated', `${site.code}: rate ${site.hourlyRate} ${site.currency}`, { changes });
      return site;
    },
    saveFxRates: async (rates) => {
      admin();
      rates.forEach((r, i) => {
        if (!/^[A-Za-z]{3}$/.test(r.currency)) invalid(`rates[${i}].currency`, 'Currency must be a 3-letter code.');
        if (!(r.rateToDkk > 0)) invalid(`rates[${i}].rateToDkk`, 'Rate must be above zero.');
      });
      for (const r of rates) {
        const currency = r.currency.toUpperCase();
        const row = db.fxRates.find((x) => x.currency === currency);
        const rate = currency === 'DKK' ? 1 : r.rateToDkk;
        if (row) row.rateToDkk = rate;
        else db.fxRates.push({ currency, rateToDkk: rate });
      }
      db.fxRates.sort((a, b) => a.currency.localeCompare(b.currency));
      ctx.audit('Settings', null, 'FxRates', rates.map((r) => `${r.currency}=${r.rateToDkk}`).join(', '));
      return db.fxRates;
    },
  };
}
