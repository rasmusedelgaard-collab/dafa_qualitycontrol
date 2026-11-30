// Order endpoints of the mock, with demo orders shaped like the .NET DemoOrderSource: one
// production order per day and a purchase order every other day, two weeks back to ten days ahead.
import type { Api } from '../api';
import type { Order, OrderHistory, Site } from '../types';
import { canSeeSite, MAX_PAGE_SIZE, newId, type MockDb } from './db';
import { fail, type MockContext } from './mockApi';

export const ITEMS = [
  ['10-2041', 'EPDM door seal profile 12x8 mm', 'PROFILE', 'm', 500, 5000],
  ['10-2177', 'Silicone window gasket profile D-shape', 'PROFILE', 'm', 300, 3000],
  ['20-3310', 'PE foam tape 19x3 mm, single-sided', 'TAPE', 'roll', 50, 400],
  ['20-3455', 'PU foam tape 25x6 mm, acrylic adhesive', 'TAPE', 'roll', 40, 300],
  ['30-1108', 'Die-cut EPDM gasket 120x80 mm', 'GASKET', 'pcs', 1000, 20000],
  ['30-1290', 'Die-cut cellular rubber gasket, ring 65 mm', 'GASKET', 'pcs', 2000, 30000],
  ['40-0712', 'Vapour barrier membrane 0.2 mm', 'MEMBRANE', 'm2', 200, 2000],
  ['50-0855', 'Moulded NBR grommet 22 mm', 'MOULDED', 'pcs', 1000, 15000],
] as const;
export const CUSTOMERS = ['Nordic Ventilation A/S', 'Euro Window Systems GmbH', 'Scandi Appliances AB', 'Alpine Doors S.p.A.', 'Baltic Bus Bodies', 'Harbour Marine Ltd.'];
export const PURCHASES = [
  ['S-1001', 'Nordic Polymer Supply ApS', 'R-100', 'EPDM compound 70 Shore A', 'kg'],
  ['S-1002', 'Baltic Rubber Compounds', 'R-210', 'Silicone compound 60 Shore A', 'kg'],
  ['S-1003', 'Adhesive Coatings GmbH', 'R-330', 'Acrylic adhesive transfer film', 'm2'],
  ['S-1004', 'Vistula Foam sp. z o.o.', 'R-410', 'PE foam sheet 3 mm', 'm2'],
  ['S-1005', 'Po Valley Packaging S.r.l.', 'R-520', 'Cardboard box 400x300x200', 'pcs'],
  ['S-1006', 'Tianjin Elastomer Materials Co.', 'R-610', 'NBR compound 65 Shore A', 'kg'],
] as const;

/** Small deterministic PRNG (mulberry32). */
function prng(seed: number) {
  let a = seed >>> 0;
  return (max: number) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * max);
  };
}

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const round = (v: number, unit: string) => (unit === 'pcs' ? Math.floor(v / 100) * 100 : Math.floor(v / 10) * 10);

export function demoOrders(sites: Site[], now = Date.now()): Order[] {
  const today = Math.floor(now / DAY) * DAY;
  const syncedAt = new Date(now).toISOString();
  const out: Order[] = [];
  for (const site of sites) {
    const siteSeed = [...site.code].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 17);
    for (let offset = -14; offset <= 10; offset++) {
      const day = today + offset * DAY;
      const dayNo = Math.floor(day / DAY);
      const r = prng(siteSeed * 397 + dayNo);
      const [itemNo, itemName, type, unit, min, max] = ITEMS[r(ITEMS.length)]!;
      out.push({
        id: newId(),
        siteId: site.id,
        siteCode: site.code,
        kind: 'Production',
        orderNo: `${site.code}-MO-${String(dayNo % 100000).padStart(5, '0')}`,
        itemNo,
        itemName,
        productTypeCode: type,
        quantity: round(min + r(max - min), unit),
        unit,
        customerName: CUSTOMERS[r(CUSTOMERS.length)]!,
        supplierNumber: null,
        supplierName: null,
        plannedStart: iso(day),
        plannedEnd: iso(day + (2 + r(4)) * DAY),
        status: offset < -5 ? 'Finished' : offset <= 0 ? 'In progress' : 'Released',
        syncedAt,
      });
      if (dayNo % 2 !== 0) continue;
      const [number, name, pItem, pName, pUnit] = PURCHASES[r(PURCHASES.length)]!;
      out.push({
        id: newId(),
        siteId: site.id,
        siteCode: site.code,
        kind: 'Purchase',
        orderNo: `${site.code}-PU-${String(dayNo % 100000).padStart(5, '0')}`,
        itemNo: pItem,
        itemName: pName,
        productTypeCode: null,
        quantity: round(100 + r(4900), pUnit),
        unit: pUnit,
        customerName: null,
        supplierNumber: number,
        supplierName: name,
        plannedStart: iso(day - 14 * DAY),
        plannedEnd: iso(day),
        status: offset < 0 ? 'Received' : 'Ordered',
        syncedAt,
      });
    }
  }
  return out;
}

type OrdersApi = Pick<Api, 'searchOrders' | 'lookupOrder' | 'getOrder' | 'getOrderSourceStatus' | 'syncOrders'>;

function candidates(code: string): string[] {
  const value = code.trim();
  if (!value) return [];
  const cut = Math.max(value.lastIndexOf(':'), value.lastIndexOf('/'), value.lastIndexOf('='), value.lastIndexOf('#'));
  const list = [value];
  if (cut >= 0 && cut < value.length - 1) list.push(value.slice(cut + 1).trim());
  return [...new Set(list.map((c) => c.toUpperCase()))];
}

function status(db: MockDb) {
  return db.sites.map((s) => {
    const mine = db.orders.filter((o) => o.siteId === s.id);
    return {
      siteId: s.id,
      siteCode: s.code,
      siteName: s.name,
      source: 'Demo',
      productionOrders: mine.filter((o) => o.kind === 'Production').length,
      purchaseOrders: mine.filter((o) => o.kind === 'Purchase').length,
      lastSyncedAt: mine.reduce<string | null>((m, o) => (m && m > o.syncedAt ? m : o.syncedAt), null),
    };
  });
}

export function ordersApi(ctx: MockContext): OrdersApi {
  const { db } = ctx;
  const visible = () => {
    const u = ctx.user();
    if (u.isExternal) {
      const number = db.suppliers.find((s) => s.id === u.supplierId)?.number;
      return db.orders.filter((o) => o.kind === 'Purchase' && !!number && o.supplierNumber === number);
    }
    return db.orders.filter((o) => canSeeSite(u, o.siteId));
  };
  return {
    searchOrders: async (query = {}) => {
      const q = query.q?.trim().toLowerCase() ?? '';
      const rows = visible()
        .filter((o) => (!query.siteId || o.siteId === query.siteId) && (!query.kind || o.kind === query.kind))
        // Round 3, batch A: the orders of one item or one customer (from the search).
        .filter((o) => (!query.itemNo?.trim() || o.itemNo === query.itemNo.trim()) && (!query.customer?.trim() || o.customerName === query.customer.trim()))
        .filter((o) => !q || [o.orderNo, o.itemNo, o.itemName, o.customerName ?? '', o.supplierName ?? ''].some((v) => v.toLowerCase().includes(q)))
        .sort((a, b) => (b.plannedStart ?? '').localeCompare(a.plannedStart ?? '') || b.orderNo.localeCompare(a.orderNo));
      const page = Math.max(1, query.page ?? 1);
      const size = Math.min(MAX_PAGE_SIZE, Math.max(1, query.pageSize ?? 25));
      return { items: rows.slice((page - 1) * size, page * size), total: rows.length, page, pageSize: size };
    },
    lookupOrder: async (code) => {
      const wanted = candidates(code);
      return visible().filter((o) => wanted.includes(o.orderNo.toUpperCase()));
    },
    getOrder: async (id) => visible().find((o) => o.id === id) ?? fail(404, 'Not found', 'The order was not found.'),
    getOrderSourceStatus: async () => {
      ctx.requireRole('Admin');
      return status(db);
    },
    syncOrders: async () => {
      ctx.requireRole('Admin');
      const fresh = demoOrders(db.sites);
      let added = 0;
      for (const o of fresh) {
        const known = db.orders.find((x) => x.siteId === o.siteId && x.kind === o.kind && x.orderNo === o.orderNo);
        if (known) {
          known.status = o.status;
          known.syncedAt = o.syncedAt;
        } else {
          db.orders.push(o);
          added++;
        }
      }
      const summary = `Demo orders synced: ${added} new.`;
      ctx.audit('Orders', null, 'Sync', summary);
      return { summary, sites: status(db) };
    },
  };
}

type HistoryFeatures = Pick<Api, 'getOrder' | 'getInspections' | 'getNcrs' | 'getComplaints'>;
const HISTORY_ROWS = 200;

/**
 * Round 3, batch A: the order page (OrderHistoryService.cs): the order through the orders feature
 * (404 when not visible), its inspections, NCRs and complaints through their registers, and the
 * defects and photos of those inspections.
 */
export function orderHistoryApi(ctx: MockContext, f: HistoryFeatures): Pick<Api, 'getOrderHistory'> {
  const { db } = ctx;
  return {
    getOrderHistory: async (id): Promise<OrderHistory> => {
      const order = await f.getOrder(id);
      const lang = ctx.user().language;
      const inspections = (await f.getInspections({ orderId: id, pageSize: HISTORY_ROWS })).items;
      const numbers = new Map(inspections.map((i) => [i.id, i.number]));
      const rows = db.inspections.filter((i) => numbers.has(i.id));
      const typeName = (typeId: string | null) => {
        const t = typeId ? db.defectCategories.flatMap((c) => c.types).find((x) => x.id === typeId) : undefined;
        return t ? t.name[lang] || t.name.en : null;
      };
      const same = (a: string | null | undefined) => (a ?? '').trim().toLowerCase() === order.orderNo.trim().toLowerCase();
      const [ncrs, complaints] = await Promise.all([
        f.getNcrs({ q: order.orderNo, siteId: order.siteId, pageSize: HISTORY_ROWS }),
        f.getComplaints({ q: order.orderNo, siteId: order.siteId, pageSize: HISTORY_ROWS }),
      ]);
      return {
        order,
        inspections,
        defects: rows
          .flatMap((i) =>
            i.defects.map((d) => ({
              id: d.id,
              inspectionId: i.id,
              inspectionNumber: i.number,
              defectTypeName: typeName(d.defectTypeId),
              description: d.description,
              severity: d.severity,
              quantity: d.quantity,
              disposition: d.disposition,
              createdAt: d.createdAt,
            })),
          )
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, HISTORY_ROWS),
        ncrs: ncrs.items.filter((n) => same(n.orderNo)),
        complaints: complaints.items.filter((c) => same(c.orderNo)),
        photos: rows
          .flatMap((i) =>
            i.photos.map((p) => ({
              id: p.id,
              inspectionId: i.id,
              inspectionNumber: i.number,
              defectId: p.defectId,
              caption: p.caption,
              annotated: p.annotated,
              uploadedAt: p.uploadedAt,
            })),
          )
          .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))
          .slice(0, HISTORY_ROWS),
      };
    },
  };
}
