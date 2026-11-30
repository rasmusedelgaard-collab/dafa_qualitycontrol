// Round 3, batch B: the customer list of each site (read only, as if synced from the ERP), like
// CustomerService and CustomerLinks on the server.
import type { Api } from '../api';
import type { Customer, CustomerRef, Id, Site } from '../types';
import { canSeeSite, MAX_PAGE_SIZE, type MockDb } from './db';
import { fail, type MockContext } from './mockApi';
import { CUSTOMERS } from './orders';

const GROUP_COUNTRIES = ['Denmark', 'Germany', 'Sweden', 'Italy', 'Lithuania', 'United Kingdom'];
const LOCAL: Record<string, { prefix: number; country: string; names: string[] }> = {
  DK: { prefix: 1, country: 'Denmark', names: ['Jysk Kabine ApS', 'Fyn Industri A/S', 'Aarhus Vindue & Dør ApS'] },
  PL: { prefix: 2, country: 'Poland', names: ['Okna Wrocław Sp. z o.o.', 'Polbus S.A.'] },
  IT: { prefix: 3, country: 'Italy', names: ['Serramenti Veneti S.r.l.', 'Frigo Lombardia S.p.A.'] },
  CN: { prefix: 4, country: 'China', names: ['Tianjin HVAC Co., Ltd.', 'Shenzhen Door Systems Co., Ltd.'] },
};

/** The demo customers of every site (CustomerSeed.cs): the order customers, a few local ones and one blocked account. */
export function seedCustomers(sites: Site[]): Customer[] {
  const syncedAt = new Date().toISOString();
  return sites.flatMap((site) => {
    const local = LOCAL[site.code];
    if (!local) return [];
    const rows = [
      ...CUSTOMERS.map((name, i) => ({ name, country: GROUP_COUNTRIES[i % GROUP_COUNTRIES.length]!, isActive: true })),
      ...local.names.map((name) => ({ name, country: local.country, isActive: true })),
      { name: `Closed Account ${local.prefix}`, country: local.country, isActive: false },
    ];
    return rows.map((r, n) => ({
      id: `c0000000-0000-4000-8000-${String(local.prefix * 1000 + n + 1).padStart(12, '0')}`,
      siteId: site.id,
      siteCode: site.code,
      number: `${local.prefix}${String(n + 1).padStart(4, '0')}`,
      name: r.name,
      country: r.country,
      isActive: r.isActive,
      source: 'Demo' as const,
      syncedAt,
    }));
  });
}

/** "Harbour  Marine Ltd." and "harbour marine ltd" give the same key (CustomerLinks.NameKey). */
export const nameKey = (name: string) => name.trim().toLowerCase().replace(/[.,]/g, '').replace(/\s+/g, ' ');

/** The one active customer of the site with this name, or undefined. */
export function matchCustomer(db: MockDb, siteId: Id, name: string | null | undefined): Customer | undefined {
  if (!name?.trim()) return undefined;
  const key = nameKey(name);
  const hits = db.customers.filter((c) => c.siteId === siteId && c.isActive && nameKey(c.name) === key);
  return hits.length === 1 ? hits[0] : undefined;
}

/** Links the complaints typed before the customer list existed, by name; returns how many. */
export function linkComplaints(db: MockDb): number {
  let linked = 0;
  for (const c of db.complaints.filter((x) => !x.customerId && x.customerName)) {
    const hit = matchCustomer(db, c.siteId, c.customerName);
    if (hit) {
      Object.assign(c, { customerId: hit.id, customerNo: hit.number, customerName: hit.name });
      linked += 1;
    }
  }
  return linked;
}

export function customersApi(ctx: MockContext): Pick<Api, 'getCustomers' | 'lookupCustomers'> {
  const { db } = ctx;
  const visible = (siteId?: Id | null) => {
    const u = ctx.user();
    if (u.isExternal) fail(403, 'Forbidden', 'Customers are internal.');
    if (siteId && !canSeeSite(u, siteId)) fail(403, 'Forbidden', 'You do not have access to this site.');
    return db.customers.filter((c) => canSeeSite(u, c.siteId) && (!siteId || c.siteId === siteId));
  };
  const byName = (a: Customer, b: Customer) => a.name.localeCompare(b.name) || a.number.localeCompare(b.number);
  return {
    getCustomers: async (query = {}) => {
      const q = (query.q ?? '').trim().toLowerCase();
      const rows = visible(query.siteId)
        .filter((c) => !q || c.number.toLowerCase().includes(q) || c.name.toLowerCase().includes(q))
        .filter((c) => query.active === undefined || c.isActive === query.active)
        .sort(byName);
      const size = Math.min(Math.max(query.pageSize ?? 50, 1), MAX_PAGE_SIZE);
      const page = Math.max(query.page ?? 1, 1);
      return { items: rows.slice((page - 1) * size, page * size), total: rows.length, page, pageSize: size };
    },
    lookupCustomers: async (siteId) =>
      visible(siteId)
        .filter((c) => c.isActive)
        .sort(byName)
        .map((c): CustomerRef => ({ id: c.id, siteId: c.siteId, number: c.number, name: c.name, country: c.country })),
  };
}
