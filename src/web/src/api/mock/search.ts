// Global search in the mock (SearchService.cs): each group is read through the feature that owns
// the register, so the scoping (sites, own supplier, shared only) is the register's own.
import type { Api } from '../api';
import type { Paged, SearchGroup, SearchResult, SelfInspectionListItem } from '../types';
import type { MockContext } from './mockApi';

export const SEARCH_MIN = 2;
const PER_GROUP = 5;

type Features = Pick<
  Api,
  'getInspections' | 'getCapas' | 'getDefects' | 'searchOrders' | 'getTemplates' | 'getSupplierInspections' | 'getSupplierCapas' | 'getSupplierDefects' | 'getComplaints' | 'getSelfInspections' | 'getSupplierSelfInspections'
>;

const join = (sep: string, ...parts: (string | null | undefined)[]) => parts.filter((p): p is string => !!p && p.trim() !== '').join(sep) || null;
const item = (no?: string | null, name?: string | null) => join(' ', no, name);
/** "Type: description", or one of them when the other is empty or the same text. */
const defectTitle = (type: string | null | undefined, description: string) => (type && type.trim().toLowerCase() === description.trim().toLowerCase() ? type : (join(': ', type, description) ?? ''));

/** Release 4, batch I: supplier users see their own self-inspections without the supplier name or DAFA site. */
function selfInspectionGroup(page: Paged<SelfInspectionListItem>, internalUser: boolean): SearchGroup {
  return {
    kind: 'selfInspections',
    total: page.total,
    items: page.items.map((s) => ({
      id: s.id,
      title: s.number,
      subtitle: internalUser ? join(' · ', s.supplierName, s.orderNo, item(s.itemNo, s.itemName)) : join(' · ', s.orderNo, item(s.itemNo, s.itemName)),
      status: s.status,
      siteCode: internalUser ? s.siteCode : null,
      link: `/self-inspections/${s.id}`,
    })),
  };
}

export function searchApi(ctx: MockContext, f: Features): Pick<Api, 'search'> {
  const { db } = ctx;
  return {
    search: async (raw) => {
      const u = ctx.user();
      const q = (raw ?? '').trim().slice(0, 100);
      const result: SearchResult = { q, groups: [] };
      if (q.length < SEARCH_MIN) return result;
      const groups: SearchGroup[] = [];
      const lang = u.language;
      if (u.isExternal) {
        const [inspections, capas, defects] = await Promise.all([f.getSupplierInspections({ q, pageSize: PER_GROUP }), f.getSupplierCapas({ q, pageSize: PER_GROUP }), f.getSupplierDefects({ q, pageSize: PER_GROUP })]);
        groups.push({
          kind: 'inspections',
          total: inspections.total,
          items: inspections.items.map((i) => ({ id: i.id, title: i.number, subtitle: join(' · ', i.orderNo, item(i.itemNo, i.itemName)), status: i.status, link: `/inspections/${i.id}` })),
        });
        groups.push({ kind: 'capas', total: capas.total, items: capas.items.map((c) => ({ id: c.id, title: c.number, subtitle: c.title, status: c.status, link: `/capa/${c.id}` })) });
        groups.push({
          kind: 'defects',
          total: defects.total,
          items: defects.items.map((d) => ({
            id: d.id,
            title: defectTitle(d.defectTypeName, d.description),
            subtitle: join(' · ', d.inspectionNumber, item(d.itemNo, d.itemName)),
            status: d.severity,
            link: `/inspections/${d.inspectionId}`,
          })),
        });
        groups.push(selfInspectionGroup(await f.getSupplierSelfInspections({ q, pageSize: PER_GROUP }), false));
      } else {
        const [inspections, capas, defects, orders] = await Promise.all([
          f.getInspections({ q, pageSize: PER_GROUP }),
          f.getCapas({ q, pageSize: PER_GROUP }),
          f.getDefects({ q, pageSize: PER_GROUP }),
          f.searchOrders({ q, pageSize: PER_GROUP }),
        ]);
        groups.push({
          kind: 'inspections',
          total: inspections.total,
          items: inspections.items.map((i) => ({
            id: i.id,
            title: i.number,
            subtitle: join(' · ', i.orderNo, item(i.itemNo, i.itemName), i.supplierName ?? i.customerName),
            status: i.status,
            siteCode: i.siteCode,
            link: `/inspections/${i.id}`,
          })),
        });
        groups.push({
          kind: 'capas',
          total: capas.total,
          items: capas.items.map((c) => ({ id: c.id, title: c.number, subtitle: join(' · ', c.title, c.supplierName), status: c.status, siteCode: c.siteCode, link: `/capa/${c.id}` })),
        });
        const typeName = (id: string | null) => {
          const t = id ? db.defectCategories.flatMap((c) => c.types).find((x) => x.id === id) : undefined;
          return t ? t.name[lang] || t.name.en : null;
        };
        groups.push({
          kind: 'defects',
          total: defects.total,
          items: defects.items.map((d) => ({
            id: d.id,
            title: defectTitle(typeName(d.defectTypeId), d.description),
            subtitle: join(' · ', d.inspectionNumber, item(d.itemNo, d.itemName)),
            status: d.severity,
            siteCode: d.siteCode,
            link: `/inspections/${d.inspectionId}`,
          })),
        });
        const canInspect = ['Inspector', 'ProductionUser', 'QcManager'].some((r) => u.roles.includes(r as never));
        groups.push({
          kind: 'orders',
          total: orders.total,
          items: orders.items.map((o) => ({
            id: o.id,
            title: o.orderNo,
            subtitle: join(' · ', item(o.itemNo, o.itemName), o.supplierName ?? o.customerName),
            status: o.kind,
            siteCode: o.siteCode,
            link: canInspect ? `/inspect/new?order=${o.id}` : `/inspections?q=${encodeURIComponent(o.orderNo)}`,
          })),
        });
        const lower = q.toLowerCase();
        const suppliers = db.suppliers.filter((s) => s.name.toLowerCase().includes(lower) || s.number.toLowerCase().includes(lower)).sort((a, b) => a.name.localeCompare(b.name));
        const scorecard = ['QcManager', 'Management', 'Admin'].some((r) => u.roles.includes(r as never));
        groups.push({
          kind: 'suppliers',
          total: suppliers.length,
          items: suppliers
            .slice(0, PER_GROUP)
            .map((s) => ({ id: s.id, title: s.name, subtitle: join(' · ', s.number, s.country), status: s.isActive ? null : 'Inactive', link: scorecard ? `/suppliers/${s.id}` : `/inspections?supplier=${s.id}` })),
        });
        // Release 4, batch I: customer complaints and supplier self-inspections, scoped like their registers.
        const [complaints, selfInspections] = await Promise.all([f.getComplaints({ q, pageSize: PER_GROUP }), f.getSelfInspections({ q, pageSize: PER_GROUP })]);
        groups.push({
          kind: 'complaints',
          total: complaints.total,
          items: complaints.items.map((c) => ({ id: c.id, title: c.number, subtitle: join(' · ', c.customerName, item(c.itemNo, c.itemName)), status: c.status, siteCode: c.siteCode, link: `/complaints/${c.id}` })),
        });
        groups.push(selfInspectionGroup(selfInspections, true));
        if (u.roles.includes('Admin')) {
          const templates = (await f.getTemplates()).filter((t) => t.name.toLowerCase().includes(lower) || (t.description ?? '').toLowerCase().includes(lower));
          groups.push({
            kind: 'checklists',
            total: templates.length,
            items: templates.slice(0, PER_GROUP).map((t) => ({ id: t.id, title: `${t.name} v${t.version}`, subtitle: t.description, status: t.status, link: `/templates/${t.id}` })),
          });
        }
      }
      result.groups = groups.filter((g) => g.total > 0);
      return result;
    },
  };
}
