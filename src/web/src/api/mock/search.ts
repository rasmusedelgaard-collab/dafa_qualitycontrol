// Global search in the mock (SearchService.cs): each group is read through the feature that owns
// the register, so the scoping (sites, own supplier, shared only) is the register's own. Round 3,
// batch A: items and customers (from the orders the user can see), NCRs, orders open their order
// page, and the full results view pages through one kind. Round 3, batch B: customers come from
// the customer list (number and name, per site), with their orders and complaints.
import type { Api } from '../api';
import type { Order, Paged, SearchGroup, SearchHit, SearchKind, SearchResult, SelfInspectionListItem } from '../types';
import { canSeeSite, MAX_PAGE_SIZE } from './db';
import type { MockContext } from './mockApi';

export const SEARCH_MIN = 2;
export const PER_GROUP = 5;
const MAX_SEARCH_PAGE = 100;

type Features = Pick<
  Api,
  | 'getInspections'
  | 'getCapas'
  | 'getDefects'
  | 'searchOrders'
  | 'getTemplates'
  | 'getSupplierInspections'
  | 'getSupplierCapas'
  | 'getSupplierDefects'
  | 'getComplaints'
  | 'getSelfInspections'
  | 'getSupplierSelfInspections'
  | 'getNcrs'
>;

const join = (sep: string, ...parts: (string | null | undefined)[]) => parts.filter((p): p is string => !!p && p.trim() !== '').join(sep) || null;
const item = (no?: string | null, name?: string | null) => join(' ', no, name);
/** "Type: description", or one of them when the other is empty or the same text. */
const defectTitle = (type: string | null | undefined, description: string) => (type && type.trim().toLowerCase() === description.trim().toLowerCase() ? type : (join(': ', type, description) ?? ''));

/** The page asked for one kind; every other kind gets its first PER_GROUP hits. */
interface Window {
  kind?: SearchKind;
  page: number;
  size: number;
}
const slice = (w: Window, kind: SearchKind) => (w.kind === kind ? { page: w.page, pageSize: w.size } : { page: 1, pageSize: PER_GROUP });
const group = (w: Window, kind: SearchKind, total: number, items: SearchHit[]): SearchGroup => ({ kind, total, ...slice(w, kind), items });
const pageOf = <T,>(w: Window, kind: SearchKind, rows: T[]) => {
  const { page, pageSize } = slice(w, kind);
  return rows.slice((page - 1) * pageSize, page * pageSize);
};

/** Items or customers of the visible orders, with their order counts, sorted by key. */
function grouped(orders: Order[], key: (o: Order) => string | null, name?: (o: Order) => string) {
  const map = new Map<string, { key: string; name: string | null; orders: number }>();
  for (const o of orders) {
    const k = key(o);
    if (!k) continue;
    const g = map.get(k) ?? { key: k, name: name ? name(o) : null, orders: 0 };
    g.orders++;
    map.set(k, g);
  }
  return [...map.values()].sort((a, b) => a.key.localeCompare(b.key));
}

/** Release 4, batch I: supplier users see their own self-inspections without the supplier name or DAFA site. */
function selfInspectionGroup(w: Window, page: Paged<SelfInspectionListItem>, internalUser: boolean): SearchGroup {
  return group(
    w,
    'selfInspections',
    page.total,
    page.items.map((s) => ({
      id: s.id,
      title: s.number,
      subtitle: internalUser ? join(' · ', s.supplierName, s.orderNo, item(s.itemNo, s.itemName)) : join(' · ', s.orderNo, item(s.itemNo, s.itemName)),
      status: s.status,
      siteCode: internalUser ? s.siteCode : null,
      link: `/self-inspections/${s.id}`,
    })),
  );
}

export function searchApi(ctx: MockContext, f: Features): Pick<Api, 'search'> {
  const { db } = ctx;
  return {
    search: async (raw, options = {}) => {
      const u = ctx.user();
      const q = (raw ?? '').trim().slice(0, 100);
      const result: SearchResult = { q, groups: [] };
      if (q.length < SEARCH_MIN) return result;
      const w: Window = { kind: options.kind, page: Math.max(1, options.page ?? 1), size: Math.min(MAX_SEARCH_PAGE, Math.max(1, options.pageSize ?? 25)) };
      const groups: SearchGroup[] = [];
      const lang = u.language;
      const lower = q.toLowerCase();
      if (u.isExternal) {
        const [inspections, capas, defects] = await Promise.all([
          f.getSupplierInspections({ q, ...slice(w, 'inspections') }),
          f.getSupplierCapas({ q, ...slice(w, 'capas') }),
          f.getSupplierDefects({ q, ...slice(w, 'defects') }),
        ]);
        groups.push(
          group(
            w,
            'inspections',
            inspections.total,
            inspections.items.map((i) => ({ id: i.id, title: i.number, subtitle: join(' · ', i.orderNo, item(i.itemNo, i.itemName)), status: i.status, link: `/inspections/${i.id}` })),
          ),
        );
        groups.push(group(w, 'capas', capas.total, capas.items.map((c) => ({ id: c.id, title: c.number, subtitle: c.title, status: c.status, link: `/capa/${c.id}` }))));
        groups.push(
          group(
            w,
            'defects',
            defects.total,
            defects.items.map((d) => ({
              id: d.id,
              title: defectTitle(d.defectTypeName, d.description),
              subtitle: join(' · ', d.inspectionNumber, item(d.itemNo, d.itemName)),
              status: d.severity,
              link: `/inspections/${d.inspectionId}`,
            })),
          ),
        );
        groups.push(selfInspectionGroup(w, await f.getSupplierSelfInspections({ q, ...slice(w, 'selfInspections') }), false));
      } else {
        const [visibleOrders, orders, inspections, defects, ncrs, capas, complaints, selfInspections] = await Promise.all([
          f.searchOrders({ q, pageSize: MAX_PAGE_SIZE }),
          f.searchOrders({ q, ...slice(w, 'orders') }),
          f.getInspections({ q, ...slice(w, 'inspections') }),
          f.getDefects({ q, ...slice(w, 'defects') }),
          f.getNcrs({ q, ...slice(w, 'ncrs') }),
          f.getCapas({ q, ...slice(w, 'capas') }),
          f.getComplaints({ q, ...slice(w, 'complaints') }),
          f.getSelfInspections({ q, ...slice(w, 'selfInspections') }),
        ]);
        // Items first: an item number or name opens the item with all its orders.
        const items = grouped(
          visibleOrders.items.filter((o) => o.itemNo && (o.itemNo.toLowerCase().includes(lower) || o.itemName.toLowerCase().includes(lower))),
          (o) => o.itemNo,
          (o) => o.itemName,
        );
        groups.push(
          group(
            w,
            'items',
            items.length,
            pageOf(w, 'items', items).map((g) => ({
              id: `item:${g.key}`,
              title: g.key,
              subtitle: g.name,
              orders: g.orders,
              link: `/orders?item=${encodeURIComponent(g.key)}`,
            })),
          ),
        );
        groups.push(
          group(
            w,
            'orders',
            orders.total,
            orders.items.map((o) => ({
              id: o.id,
              title: o.orderNo,
              subtitle: join(' · ', item(o.itemNo, o.itemName), o.supplierName ?? o.customerName),
              status: o.kind,
              siteCode: o.siteCode,
              link: `/orders/${o.id}`,
            })),
          ),
        );
        groups.push(
          group(
            w,
            'inspections',
            inspections.total,
            inspections.items.map((i) => ({
              id: i.id,
              title: i.number,
              subtitle: join(' · ', i.orderNo, item(i.itemNo, i.itemName), i.supplierName ?? i.customerName),
              status: i.status,
              siteCode: i.siteCode,
              link: `/inspections/${i.id}`,
            })),
          ),
        );
        const typeName = (id: string | null) => {
          const t = id ? db.defectCategories.flatMap((c) => c.types).find((x) => x.id === id) : undefined;
          return t ? t.name[lang] || t.name.en : null;
        };
        groups.push(
          group(
            w,
            'defects',
            defects.total,
            defects.items.map((d) => ({
              id: d.id,
              title: defectTitle(typeName(d.defectTypeId), d.description),
              subtitle: join(' · ', d.inspectionNumber, item(d.itemNo, d.itemName)),
              status: d.severity,
              siteCode: d.siteCode,
              link: `/inspections/${d.inspectionId}`,
            })),
          ),
        );
        groups.push(
          group(
            w,
            'ncrs',
            ncrs.total,
            ncrs.items.map((n) => ({
              id: n.id,
              title: n.number,
              subtitle: join(' · ', n.orderNo, item(n.itemNo, n.itemName), n.supplierName),
              status: n.status,
              siteCode: n.siteCode,
              link: `/ncr/${n.id}`,
            })),
          ),
        );
        groups.push(
          group(
            w,
            'capas',
            capas.total,
            capas.items.map((c) => ({ id: c.id, title: c.number, subtitle: join(' · ', c.title, c.supplierName), status: c.status, siteCode: c.siteCode, link: `/capa/${c.id}` })),
          ),
        );
        // Release 4, batch I: customer complaints and supplier self-inspections, scoped like their registers.
        groups.push(
          group(
            w,
            'complaints',
            complaints.total,
            complaints.items.map((c) => ({
              id: c.id,
              title: c.number,
              subtitle: join(' · ', c.customerName, item(c.itemNo, c.itemName)),
              status: c.status,
              siteCode: c.siteCode,
              link: `/complaints/${c.id}`,
            })),
          ),
        );
        groups.push(selfInspectionGroup(w, selfInspections, true));
        const suppliers = db.suppliers.filter((s) => s.name.toLowerCase().includes(lower) || s.number.toLowerCase().includes(lower)).sort((a, b) => a.name.localeCompare(b.name));
        const scorecard = ['QcManager', 'Management', 'Admin'].some((r) => u.roles.includes(r as never));
        groups.push(
          group(
            w,
            'suppliers',
            suppliers.length,
            pageOf(w, 'suppliers', suppliers).map((s) => ({
              id: s.id,
              title: s.name,
              subtitle: join(' · ', s.number, s.country),
              status: s.isActive ? null : 'Inactive',
              link: scorecard ? `/suppliers/${s.id}` : `/inspections?supplier=${s.id}`,
            })),
          ),
        );
        // Customers from the customer list of the visible sites; each opens its orders at its site
        // and links to its complaints. Before the first customer sync: the names on the orders.
        const master = db.customers.filter((c) => canSeeSite(u, c.siteId));
        if (master.length > 0) {
          const customers = master
            .filter((c) => c.number.toLowerCase().includes(lower) || c.name.toLowerCase().includes(lower))
            .sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.name.localeCompare(b.name) || a.number.localeCompare(b.number));
          groups.push(
            group(
              w,
              'customers',
              customers.length,
              pageOf(w, 'customers', customers).map((c) => ({
                id: c.id,
                title: c.name,
                subtitle: c.number,
                siteCode: c.siteCode,
                orders: db.orders.filter((o) => o.siteId === c.siteId && o.customerName === c.name).length,
                complaints: db.complaints.filter((x) => x.customerId === c.id).length,
                complaintsLink: `/complaints?site=${c.siteId}&customer=${c.id}&status=all`,
                link: `/orders?customer=${encodeURIComponent(c.name)}&site=${c.siteId}`,
              })),
            ),
          );
        } else {
          const customers = grouped(
            visibleOrders.items.filter((o) => (o.customerName ?? '').toLowerCase().includes(lower)),
            (o) => o.customerName,
          );
          groups.push(
            group(
              w,
              'customers',
              customers.length,
              pageOf(w, 'customers', customers).map((g) => ({
                id: `customer:${g.key}`,
                title: g.key,
                orders: g.orders,
                link: `/orders?customer=${encodeURIComponent(g.key)}`,
              })),
            ),
          );
        }
        if (u.roles.includes('Admin')) {
          const templates = (await f.getTemplates()).filter((t) => t.name.toLowerCase().includes(lower) || (t.description ?? '').toLowerCase().includes(lower));
          groups.push(
            group(
              w,
              'checklists',
              templates.length,
              pageOf(w, 'checklists', templates).map((t) => ({ id: t.id, title: `${t.name} v${t.version}`, subtitle: t.description, status: t.status, link: `/templates/${t.id}` })),
            ),
          );
        }
      }
      result.groups = groups.filter((g) => g.total > 0);
      return result;
    },
  };
}
