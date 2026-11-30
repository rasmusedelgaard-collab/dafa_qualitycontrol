// Demo data for the in-browser mock. Same people and sites as the .NET seeder (fictional names).
import type { Site } from '../types';
import { addAudit, DEFAULT_MAX_UPLOAD_MB, initials, NOTIFICATION_ADMIN_DEFAULTS, RETENTION_DEFAULTS, type MockDb, type MockUser } from './db';
import { demoOrders, ITEMS, PURCHASES } from './orders';
import { seedTemplates } from './templates';
import { seedCapas } from './capas';
import { seedDefectCatalogue, seedInspectionTypes, seedProductTypes, seedSuppliers } from './seedReference';
import { seedSpecs } from './specifications';
import { emptyFlow } from './flow';
import { emptyDocs } from './documents';
import { SELF_DEFAULTS } from './selfInspections';
import { seedCustomers } from './customers';

export const SITE_IDS = {
  DK: '5a000000-0000-4000-8000-000000000001',
  PL: '5a000000-0000-4000-8000-000000000002',
  IT: '5a000000-0000-4000-8000-000000000003',
  CN: '5a000000-0000-4000-8000-000000000004',
} as const;

const sites: Site[] = [
  { id: SITE_IDS.DK, code: 'DK', name: 'Denmark', legalEntity: 'DAFA A/S', country: 'Denmark', currency: 'DKK', hourlyRate: 450, isActive: true },
  { id: SITE_IDS.PL, code: 'PL', name: 'Poland', legalEntity: 'DAFA Polska sp. z o.o.', country: 'Poland', currency: 'PLN', hourlyRate: 120, isActive: true },
  { id: SITE_IDS.IT, code: 'IT', name: 'Italy', legalEntity: 'DAFA Italia S.r.l.', country: 'Italy', currency: 'EUR', hourlyRate: 42, isActive: true },
  { id: SITE_IDS.CN, code: 'CN', name: 'China', legalEntity: 'DAFA Sealing Technology (Tianjin) Co., Ltd.', country: 'China', currency: 'CNY', hourlyRate: 160, isActive: true },
];

function user(n: number, name: string, title: string, roles: MockUser['roles'], siteIds: string[], language: MockUser['language']): MockUser {
  return {
    id: `0a000000-0000-4000-8000-${n.toString().padStart(12, '0')}`,
    name,
    email: `${name.toLowerCase().replace(/\s+/g, '.')}@example.com`,
    initials: initials(name),
    title,
    roles,
    siteIds,
    language,
    isExternal: false,
    supplierId: null,
    active: true,
  };
}

/** Demo supplier users (demo data only, like SupplierSeed.cs): Vistula Foam and Baltic Rubber Compounds. */
function supplierUsers(db: MockDb): MockUser[] {
  const make = (n: number, number: string, name: string, email: string, title: string): MockUser | null => {
    const supplier = db.suppliers.find((s) => s.number === number);
    if (!supplier) return null;
    const accepted = new Date(Date.now() - 29 * 86_400_000).toISOString();
    return {
      id: `0a000000-0000-4000-8000-${n.toString().padStart(12, '0')}`,
      name,
      email,
      initials: initials(name),
      title,
      roles: ['Supplier'],
      siteIds: [],
      language: 'en',
      isExternal: true,
      supplierId: supplier.id,
      active: true,
      invitedAt: new Date(Date.now() - 30 * 86_400_000).toISOString(),
      invitationAcceptedAt: accepted,
      lastSignInAt: accepted,
    };
  };
  return [
    make(20, 'S-1004', 'Katarzyna Zielińska', 'katarzyna.zielinska@vistula-foam.example.com', 'Quality engineer, Vistula Foam'),
    make(21, 'S-1002', 'Tomas Petrauskas', 'tomas.petrauskas@baltic-rubber.example.com', 'Quality manager, Baltic Rubber'),
  ].filter((u): u is MockUser => u !== null);
}

export function seedDb(): MockDb {
  const db: MockDb = {
    sites: sites.map((s) => ({ ...s })),
    users: [
      user(1, 'Mette Holm', 'QC manager, Denmark', ['QcManager', 'Inspector'], [SITE_IDS.DK], 'da'),
      user(2, 'Jonas Berg', 'QC inspector, Denmark', ['Inspector'], [SITE_IDS.DK], 'da'),
      user(3, 'Freja Lund', 'Production operator, Denmark', ['ProductionUser'], [SITE_IDS.DK], 'da'),
      user(4, 'Anna Kowalska', 'QC manager, Poland', ['QcManager', 'Inspector'], [SITE_IDS.PL], 'pl'),
      user(5, 'Piotr Nowak', 'QC inspector, Poland', ['Inspector'], [SITE_IDS.PL], 'pl'),
      user(6, 'Giulia Rossi', 'QC inspector, Italy', ['Inspector', 'QcManager'], [SITE_IDS.IT], 'it'),
      user(7, 'Li Wei', 'QC inspector, China', ['Inspector', 'QcManager'], [SITE_IDS.CN], 'en'),
      user(8, 'Sara Dahl', 'Group quality manager (admin)', ['Admin', 'QcManager'], [], 'en'),
      user(9, 'Henrik Vang', 'Group management', ['Management'], [], 'en'),
    ],
    notifications: [],
    audit: [],
    outbox: [],
    inspectionTypes: seedInspectionTypes(),
    productTypes: seedProductTypes(),
    suppliers: [],
    defectCategories: seedDefectCatalogue(),
    fxRates: [
      { currency: 'CNY', rateToDkk: 0.95 },
      { currency: 'DKK', rateToDkk: 1 },
      { currency: 'EUR', rateToDkk: 7.46 },
      { currency: 'PLN', rateToDkk: 1.74 },
    ],
    orders: [],
    templates: [],
    inspections: [],
    capas: [],
    invitations: [],
    capaEscalationText: null,
    retention: { ...RETENTION_DEFAULTS },
    // Off until an administrator switches it on, as on the server.
    integration: { ai: { enabled: false, defectSuggestions: true, rootCauseSuggestions: true }, reportingKeys: [] },
    retentionTypes: {},
    retentionLastRun: null,
    formerUserSeq: 0,
    items: [],
    general: { maxUploadMb: DEFAULT_MAX_UPLOAD_MB, logo: null, darkLogo: null },
    notificationAdmin: { ...NOTIFICATION_ADMIN_DEFAULTS, failedExtraUserIds: [], overdueExtraUserIds: [] },
    masterData: {
      sources: { Items: 'None', ProductTypes: 'None', Suppliers: 'None', Customers: 'None' },
      scheduleHours: 24,
      powerBi: { tenantId: '', clientId: '', workspaceId: '', datasetId: '', itemsQuery: '', productTypesQuery: '', suppliersQuery: '', customersQuery: '' },
      status: {},
    },
    specs: {},
    flow: emptyFlow(),
    docs: emptyDocs(),
    complaints: [],
    customers: [],
    selfInspections: [],
    selfSettings: { ...SELF_DEFAULTS, rules: [] },
  };
  // The item master of the demo orders, as if typed in by hand (like QualitySeed.SeedDemoItemsAsync).
  db.items = [
    ...ITEMS.map(([number, name, type, unit]) => ({ number, name, productTypeCode: type as string | null, unit })),
    ...PURCHASES.map(([, , number, name, unit]) => ({ number, name, productTypeCode: null, unit })),
  ].map((i, n) => ({ id: `1c000000-0000-4000-8000-${(n + 1).toString().padStart(12, '0')}`, ...i, isActive: true, source: 'Manual' as const, syncedAt: null }));
  db.orders = demoOrders(db.sites);
  db.customers = seedCustomers(db.sites);
  const mette = db.users[0]!;
  db.suppliers = seedSuppliers(mette.id, mette.name);
  db.specs = seedSpecs(db.users[7]!.id);
  db.templates = seedTemplates(db.users[7]!.name);
  db.users.push(...supplierUsers(db));
  db.capas = seedCapas(db);
  // Like CapaSeed.cs: each demo CAPA starts its history with "Created" (the audit is newest first).
  for (const c of [...db.capas].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    const creator = db.users.find((u) => u.id === c.createdById)?.name ?? 'System';
    addAudit(db, { at: c.createdAt, userId: c.createdById, userName: creator, entityType: 'Capa', entityId: c.id, action: 'Created', text: `CAPA ${c.number} raised (demo data): ${c.title}.` }, 'oldest');
  }
  return db;
}
