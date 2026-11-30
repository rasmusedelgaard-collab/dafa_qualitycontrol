// Release 4, batch B in the mock: branding and general settings, notification preferences, items,
// master data sync (the demo has no ERP or Power BI to reach, so sources report what is missing),
// and the usage checks for deleting reference data. Same rules and messages as the .NET services.
import type { Api } from '../api';
import type { GeneralSettings, Id, LogoVariant, MasterDataEntity, MasterDataStatus, MasterDataSync, SyncSource, UsageKind } from '../types';
import { MAX_PAGE_SIZE, MAX_UPLOAD_CEILING_MB, newId, nowIso, type MockLogo } from './db';
import { fail, invalid, type MockContext } from './mockApi';
import { concerns, preferencesOf } from './preferences';

type SettingsApi = Pick<
  Api,
  | 'getBranding'
  | 'getGeneralSettings'
  | 'saveGeneralSettings'
  | 'saveNotificationSettings'
  | 'uploadLogo'
  | 'deleteLogo'
  | 'getItems'
  | 'saveItem'
  | 'getMasterData'
  | 'saveMasterDataSync'
  | 'savePowerBi'
  | 'testMasterDataSource'
  | 'syncMasterData'
  | 'getUsage'
  | 'deleteReference'
  | 'getNotificationPreferences'
  | 'saveNotificationPreferences'
>;

export const POWER_BI_SECRET_SETTING = 'MasterData:PowerBi:ClientSecret';
const SCHEDULE_CHOICES = [0, 1, 6, 12, 24, 168];
const ENTITIES: MasterDataEntity[] = ['Items', 'ProductTypes', 'Suppliers', 'Customers'];
const LABEL: Record<MasterDataEntity, string> = { Items: 'Items', ProductTypes: 'Product types', Suppliers: 'Suppliers', Customers: 'Customers' };
const SOURCE_LABEL: Record<SyncSource, string> = { None: 'none', Sql: 'ERP SQL', PowerBi: 'Power BI' };
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const tooLarge = (what: string, mb: number) => `The ${what} is too large (at most ${mb} MB).`;

function readDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsDataURL(blob);
  });
}

async function head(file: Blob, n: number): Promise<Uint8Array> {
  return new Uint8Array(await file.slice(0, n).arrayBuffer());
}

/** PNG or JPEG by their first bytes, SVG by its text (like GeneralSettingsService). */
async function sniff(file: Blob): Promise<'png' | 'jpg' | 'svg' | null> {
  const b = await head(file, 512);
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  const text = new TextDecoder().decode(b).trimStart();
  return /^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(text) ? 'svg' : null;
}

export function settingsApi(ctx: MockContext): SettingsApi {
  const { db } = ctx;
  const admin = () => ctx.requireRole('Admin');
  const logoInfo = (l: MockLogo | null) => (l ? { contentType: l.contentType, size: l.size, uploadedAt: l.uploadedAt, hasReportImage: l.hasReportImage } : null);
  const general = (): GeneralSettings => ({
    maxUploadMb: db.general.maxUploadMb,
    maxUploadCeilingMb: MAX_UPLOAD_CEILING_MB,
    logo: logoInfo(db.general.logo),
    darkLogo: logoInfo(db.general.darkLogo),
    notifications: db.notificationAdmin,
  });
  const md = db.masterData;

  const notConfigured = (entity: MasterDataEntity, source: SyncSource): string | null => {
    if (source === 'Sql') return 'The ERP connection is not set up on the server (MasterData:Sql:ConnectionString).';
    if (source === 'PowerBi') {
      const pb = md.powerBi;
      const missing = [
        !pb.tenantId && 'tenant',
        !pb.clientId && 'client id',
        `client secret on the server (${POWER_BI_SECRET_SETTING})`,
        !pb.workspaceId && 'workspace id',
        !pb.datasetId && 'dataset id',
      ].filter(Boolean);
      return `The Power BI connection is missing: ${missing.join(', ')}.`;
    }
    void entity;
    return null;
  };

  const nextRun = (entity: MasterDataEntity): string | null => {
    if (md.sources[entity] === 'None' || md.scheduleHours <= 0) return null;
    const last = md.status[entity]?.lastRunAt;
    const next = last ? new Date(new Date(last).getTime() + md.scheduleHours * 3_600_000) : new Date();
    return (next.getTime() < Date.now() ? new Date() : next).toISOString();
  };

  const syncDto = (): MasterDataSync => ({
    items: md.sources.Items,
    productTypes: md.sources.ProductTypes,
    suppliers: md.sources.Suppliers,
    customers: md.sources.Customers,
    scheduleHours: md.scheduleHours,
    scheduleChoices: SCHEDULE_CHOICES,
    powerBi: { ...md.powerBi, clientSecretConfigured: false, clientSecretSetting: POWER_BI_SECRET_SETTING },
    sql: { connectionConfigured: false, itemsQuery: false, productTypesQuery: false, suppliersQuery: false, customersQuery: false, customerSites: [] },
    status: ENTITIES.map((entity): MasterDataStatus => {
      const s = md.status[entity];
      const source = md.sources[entity];
      return {
        entity,
        source,
        notConfigured: source === 'None' ? null : notConfigured(entity, source),
        lastRunAt: s?.lastRunAt ?? null,
        ok: s?.lastRunAt ? s.ok : null,
        lastSource: s?.lastRunAt ? s.lastSource : null,
        read: s?.read ?? 0,
        added: s?.added ?? 0,
        updated: s?.updated ?? 0,
        deactivated: s?.deactivated ?? 0,
        skipped: s?.skipped ?? 0,
        error: s?.error ?? null,
        nextRunAt: nextRun(entity),
      };
    }),
  });

  /** The demo cannot reach a source: every run fails with the reason, and is audited like the server. */
  const runSync = (entity: MasterDataEntity) => {
    const source = md.sources[entity];
    const error = notConfigured(entity, source) ?? 'No sync source is chosen.';
    md.status[entity] = { lastRunAt: nowIso(), ok: false, lastSource: source, read: 0, added: 0, updated: 0, deactivated: 0, skipped: 0, error };
    ctx.audit('MasterData', null, 'Sync failed', `${LABEL[entity]} from ${SOURCE_LABEL[source]}: ${error}`);
  };

  const synced = (entity: MasterDataEntity) => md.sources[entity] !== 'None';

  const productTypeBlock = (id: Id): string | null => {
    const type = db.productTypes.find((p) => p.id === id) ?? fail(404, 'Not found', 'Product type not found.');
    if (synced('ProductTypes')) return 'Product types are synced from the ERP or Power BI, so they can only be set inactive here.';
    const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);
    const items = db.items.filter((i) => i.productTypeCode === type.code).length;
    const templates = db.templates.filter((t) => t.productTypeIds.includes(id)).length;
    const inspections = db.inspections.filter((i) => i.productTypeId === id).length;
    const reasons = [items > 0 && plural(items, 'item', 'items'), templates > 0 && plural(templates, 'checklist version', 'checklist versions'), inspections > 0 && plural(inspections, 'inspection', 'inspections')].filter(Boolean);
    return reasons.length === 0 ? null : `It is used by ${reasons.join(', ')}. Set it inactive instead.`;
  };
  const defectCount = (typeIds: Id[]) => db.inspections.flatMap((i) => i.defects).filter((d) => d.defectTypeId && typeIds.includes(d.defectTypeId)).length;
  const logged = (n: number) => (n === 1 ? '1 logged defect' : `${n} logged defects`);
  const defectTypeBlock = (id: Id): string | null => {
    if (!db.defectCategories.some((c) => c.types.some((t) => t.id === id))) fail(404, 'Not found', 'Defect type not found.');
    const n = defectCount([id]);
    return n === 0 ? null : `It is used by ${logged(n)}. Set it inactive instead.`;
  };
  const defectCategoryBlock = (id: Id): string | null => {
    const c = db.defectCategories.find((x) => x.id === id) ?? fail(404, 'Not found', 'Defect category not found.');
    const n = defectCount(c.types.map((t) => t.id));
    return n === 0 ? null : `Its defect types are used by ${logged(n)}. Set it inactive instead.`;
  };
  const block = (kind: UsageKind, id: Id) => (kind === 'product-types' ? productTypeBlock(id) : kind === 'defect-types' ? defectTypeBlock(id) : kind === 'defect-categories' ? defectCategoryBlock(id) : fail(404, 'Not found', 'Unknown kind.'));

  return {
    getBranding: async () => {
      const g = db.general;
      return { hasLogo: !!g.logo, hasDarkLogo: !!g.darkLogo, logoVersion: g.logo || g.darkLogo ? [g.logo?.uploadedAt, g.darkLogo?.uploadedAt].filter(Boolean).join('|') : null, maxUploadMb: g.maxUploadMb };
    },
    getGeneralSettings: async () => {
      admin();
      return general();
    },
    saveGeneralSettings: async (input) => {
      admin();
      if (!(Number.isInteger(input.maxUploadMb) && input.maxUploadMb >= 1 && input.maxUploadMb <= MAX_UPLOAD_CEILING_MB)) invalid('maxUploadMb', `Choose between 1 and ${MAX_UPLOAD_CEILING_MB} MB.`);
      const before = db.general.maxUploadMb;
      db.general.maxUploadMb = input.maxUploadMb;
      ctx.audit('Settings', null, 'General', `Largest upload set to ${input.maxUploadMb} MB.`, { changes: before === input.maxUploadMb ? [] : [{ field: 'Largest upload (MB)', before: String(before), after: String(input.maxUploadMb) }] });
      return general();
    },
    saveNotificationSettings: async (input) => {
      admin();
      const known = (ids: Id[]) => ids.every((id) => db.users.some((u) => u.id === id && u.active && !u.isExternal));
      if (!known(input.failedExtraUserIds)) invalid('failedExtraUserIds', 'Choose active DAFA users.');
      if (!known(input.overdueExtraUserIds)) invalid('overdueExtraUserIds', 'Choose active DAFA users.');
      if (input.failedExtraUserIds.length > 20 || input.overdueExtraUserIds.length > 20) invalid('failedExtraUserIds', 'At most 20 extra recipients.');
      db.notificationAdmin = {
        failedToSiteManagers: input.failedToSiteManagers,
        failedExtraUserIds: [...new Set(input.failedExtraUserIds)],
        overdueToSiteManagers: input.overdueToSiteManagers,
        overdueExtraUserIds: [...new Set(input.overdueExtraUserIds)],
      };
      const s = db.notificationAdmin;
      ctx.audit('Settings', null, 'Notifications', `System notifications: failed results to site QC managers ${s.failedToSiteManagers ? 'on' : 'off'} + ${s.failedExtraUserIds.length} more; overdue CAPAs to site QC managers ${s.overdueToSiteManagers ? 'on' : 'off'} + ${s.overdueExtraUserIds.length} more.`);
      return general();
    },
    uploadLogo: async (variant: LogoVariant, file, raster) => {
      admin();
      const max = db.general.maxUploadMb;
      if (file.size === 0) invalid('file', 'Choose a logo file.');
      if (file.size > max * 1024 * 1024) invalid('file', tooLarge('logo', max));
      const kind = await sniff(file);
      if (!kind) invalid('file', 'Upload the logo as PNG, JPEG or SVG.');
      if (kind === 'svg') {
        const text = await file.text();
        // The server sanitises SVG; the mock refuses what the sanitiser would refuse outright.
        if (/<!DOCTYPE|<!ENTITY/i.test(text)) invalid('file', 'The SVG file could not be read. Save it again as plain SVG, or upload a PNG.');
      }
      if (raster && (await sniff(raster)) !== 'png') invalid('raster', 'The report copy of the logo must be a PNG.');
      const contentType = kind === 'png' ? 'image/png' : kind === 'jpg' ? 'image/jpeg' : 'image/svg+xml';
      const logo: MockLogo = { contentType, size: file.size, uploadedAt: nowIso(), hasReportImage: kind !== 'svg' || !!raster, dataUrl: await readDataUrl(new Blob([file], { type: contentType })) };
      if (variant === 'dark') db.general.darkLogo = logo;
      else db.general.logo = logo;
      ctx.audit('Settings', null, 'Logo', `${variant === 'dark' ? 'Dark-mode logo' : 'Logo'} uploaded (${kind.toUpperCase()}, ${(file.size / 1024).toFixed(1)} KB).`);
      return general();
    },
    deleteLogo: async (variant) => {
      admin();
      if (variant === 'dark') db.general.darkLogo = null;
      else db.general.logo = null;
      ctx.audit('Settings', null, 'Logo', variant === 'dark' ? 'Dark-mode logo removed.' : 'Logo removed.');
      return general();
    },

    getItems: async (query = {}) => {
      admin();
      const q = (query.q ?? '').trim().toLowerCase();
      const code = query.productTypeCode?.trim().toUpperCase();
      const rows = db.items
        .filter((i) => !q || i.number.toLowerCase().includes(q) || i.name.toLowerCase().includes(q))
        .filter((i) => !code || (code === '-' ? i.productTypeCode === null : i.productTypeCode === code))
        .filter((i) => query.active === undefined || i.isActive === query.active)
        .sort((a, b) => a.number.localeCompare(b.number));
      const size = Math.min(Math.max(query.pageSize ?? 50, 1), MAX_PAGE_SIZE);
      const page = Math.max(query.page ?? 1, 1);
      return { items: rows.slice((page - 1) * size, page * size), total: rows.length, page, pageSize: size };
    },
    saveItem: async (id, input) => {
      admin();
      if (synced('Items')) fail(409, 'Conflict', 'Items are synced from the ERP or Power BI. Change them there, or switch the sync off under Settings › Data sync.');
      const number = input.number?.trim() ?? '';
      const name = input.name?.trim() ?? '';
      const unit = input.unit?.trim() ?? '';
      if (!number || number.length > 64) invalid('number', 'Item number is required (at most 64 characters).');
      if (!name || name.length > 300) invalid('name', 'Name is required (at most 300 characters).');
      if (!unit || unit.length > 16) invalid('unit', 'Unit is required (at most 16 characters).');
      if (db.items.some((i) => i.number.toLowerCase() === number.toLowerCase() && i.id !== id)) invalid('number', 'Another item already uses this number.');
      const code = input.productTypeCode?.trim().toUpperCase() || null;
      if (code && !db.productTypes.some((p) => p.code === code)) invalid('productTypeCode', 'Choose a product type.');
      let row = db.items.find((i) => i.id === id);
      if (id && !row) return fail(404, 'Not found', 'Item not found.');
      if (!row) {
        row = { id: newId(), number, name, productTypeCode: code, unit, isActive: true, source: 'Manual', syncedAt: null };
        db.items.push(row);
      }
      Object.assign(row, { number, name, productTypeCode: code, unit, isActive: input.isActive });
      ctx.audit('Item', row.id, id ? 'Updated' : 'Created', `${number} ${name}`);
      return row;
    },

    getMasterData: async () => {
      admin();
      return syncDto();
    },
    saveMasterDataSync: async (input) => {
      admin();
      const parse = (value: string, field: string): SyncSource => (['None', 'Sql', 'PowerBi'].includes(value) ? (value as SyncSource) : invalid(field, 'Choose None, Sql or PowerBi.'));
      const sources = {
        Items: parse(input.items, 'items'),
        ProductTypes: parse(input.productTypes, 'productTypes'),
        Suppliers: parse(input.suppliers, 'suppliers'),
        Customers: parse(input.customers, 'customers'),
      };
      if (!SCHEDULE_CHOICES.includes(input.scheduleHours)) invalid('scheduleHours', 'Choose one of the offered schedules.');
      const describe = () => `${ENTITIES.map((e) => `${LABEL[e]}: ${SOURCE_LABEL[md.sources[e]]}`).join(', ')}; every ${md.scheduleHours} h`;
      const before = describe();
      md.sources = sources;
      md.scheduleHours = input.scheduleHours;
      const after = describe();
      ctx.audit('Settings', null, 'Data sync', `Data sync set up: ${after}.`, { changes: before === after ? [] : [{ field: 'Data sync', before, after }] });
      return syncDto();
    },
    savePowerBi: async (input) => {
      admin();
      const tenant = input.tenantId.trim();
      const client = input.clientId.trim();
      const workspace = input.workspaceId.trim();
      const dataset = input.datasetId.trim();
      if (tenant && !GUID.test(tenant) && !/^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(tenant)) invalid('tenantId', "Enter the tenant id (a GUID) or the tenant's domain.");
      if (client && !GUID.test(client)) invalid('clientId', 'The client id is a GUID.');
      if (workspace && !GUID.test(workspace)) invalid('workspaceId', "The workspace id is a GUID (from the workspace's address in Power BI).");
      if (dataset && !GUID.test(dataset)) invalid('datasetId', "The dataset id is a GUID (from the dataset's address in Power BI).");
      for (const [field, label] of [['itemsQuery', 'Items query'], ['productTypesQuery', 'Product types query'], ['suppliersQuery', 'Suppliers query'], ['customersQuery', 'Customers query']] as const) {
        if (input[field].length > 4000) invalid(field, `${label} can be at most 4000 characters.`);
      }
      md.powerBi = {
        tenantId: tenant,
        clientId: client,
        workspaceId: workspace,
        datasetId: dataset,
        itemsQuery: input.itemsQuery.trim(),
        productTypesQuery: input.productTypesQuery.trim(),
        suppliersQuery: input.suppliersQuery.trim(),
        customersQuery: input.customersQuery.trim(),
      };
      const show = (v: string) => v || '–';
      ctx.audit('Settings', null, 'Power BI', `Power BI connection saved (tenant ${show(tenant)}, client ${show(client)}, workspace ${show(workspace)}, dataset ${show(dataset)}).`);
      return syncDto();
    },
    testMasterDataSource: async (source) => {
      admin();
      const message = source === 'sql' ? 'The ERP connection is not set up on the server (MasterData:Sql:ConnectionString).' : (notConfigured('Items', 'PowerBi') ?? '');
      ctx.audit('Settings', null, 'Connection test', `${source === 'sql' ? 'ERP SQL' : 'Power BI'} connection test: failed. ${message}`);
      return { ok: false, message };
    },
    syncMasterData: async (entity) => {
      admin();
      if (entity && !ENTITIES.includes(entity)) invalid('entity', 'Entity must be Items, ProductTypes, Suppliers or Customers.');
      if (entity && !synced(entity)) fail(409, 'Conflict', `Choose a sync source for ${LABEL[entity].toLowerCase()} first.`);
      const list = entity ? [entity] : ENTITIES.filter(synced);
      if (list.length === 0) fail(409, 'Conflict', 'No entity has a sync source yet.');
      list.forEach(runSync);
      return syncDto();
    },

    getUsage: async (kind, id) => {
      admin();
      const reason = block(kind, id);
      return { canDelete: reason === null, reason };
    },
    deleteReference: async (kind, id) => {
      admin();
      const reason = block(kind, id);
      if (reason) fail(409, 'Conflict', reason);
      if (kind === 'product-types') {
        const p = db.productTypes.find((x) => x.id === id)!;
        db.productTypes = db.productTypes.filter((x) => x.id !== id);
        ctx.audit('ProductType', id, 'Deleted', `${p.code} ${p.name.en} (never used).`);
      } else if (kind === 'defect-types') {
        const c = db.defectCategories.find((x) => x.types.some((t) => t.id === id))!;
        const t = c.types.find((x) => x.id === id)!;
        c.types = c.types.filter((x) => x.id !== id);
        ctx.audit('DefectType', id, 'Deleted', `${t.code} ${t.name.en} (never used).`);
      } else {
        const c = db.defectCategories.find((x) => x.id === id)!;
        db.defectCategories = db.defectCategories.filter((x) => x.id !== id);
        ctx.audit('DefectCategory', id, 'Deleted', `${c.name.en} with ${c.types.length === 1 ? '1 defect type' : `${c.types.length} defect types`} (never used).`);
      }
    },

    getNotificationPreferences: async () => preferencesOf(ctx.user(), db.notificationAdmin),
    saveNotificationPreferences: async (preferences) => {
      const u = ctx.user();
      for (const p of preferences) {
        if (!concerns(u, db.notificationAdmin, p.type)) invalid('type', `Unknown notification type: ${p.type}.`);
      }
      u.notificationPrefs = { ...u.notificationPrefs };
      for (const p of preferences) u.notificationPrefs[p.type] = { inApp: !!p.inApp, email: !!p.email };
      return preferencesOf(u, db.notificationAdmin);
    },
  };
}

/** The logo as a data URL for <img> (the dark one falls back to the light one); empty when none. */
export function mockLogoUrl(ctx: MockContext, theme: LogoVariant): string {
  const g = ctx.db.general;
  return (theme === 'dark' ? (g.darkLogo ?? g.logo) : g.logo)?.dataUrl ?? '';
}
