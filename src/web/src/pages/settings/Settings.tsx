import { Link, useNavigate, useParams } from 'react-router-dom';
import { permissions, useMe } from '../../app/context';
import { Suspense, type ComponentType } from 'react';
import { Card, EmptyState, Select, SkeletonRows } from '../../components';
import { lazyPage } from '../../lib/lazyPage';
import { useT } from '../../i18n';
import { NotFound } from '../NotFound';
/** The subpages, grouped as the navigation shows them (Release 4: General, Items, Data sync, Power BI and E-mail outbox added; batch I: Integrations). */
const GROUPS = [
  {
    label: 'Organisation',
    sections: [
      { value: 'general', label: 'General' },
      { value: 'sites', label: 'Sites and rates' },
      { value: 'users', label: 'Users' },
    ],
  },
  {
    label: 'Master data',
    sections: [
      { value: 'items', label: 'Items' },
      { value: 'product-types', label: 'Product types' },
      { value: 'suppliers', label: 'Suppliers' },
      { value: 'customers', label: 'Customers' },
      { value: 'data-sync', label: 'Data sync' },
      { value: 'power-bi', label: 'Power BI' },
    ],
  },
  {
    label: 'Quality',
    sections: [
      { value: 'inspection-types', label: 'Inspection types' },
      { value: 'documents', label: 'Documents' },
      { value: 'defects', label: 'Defect catalogue' },
      { value: 'capa', label: 'CAPA' },
      { value: 'approvals', label: 'Approvals' },
      { value: 'switching', label: 'Sampling switching' },
      { value: 'ncr-board', label: 'NCR board' },
      { value: 'self-inspection', label: 'Self-inspection' },
      { value: 'orders', label: 'Orders' },
      { value: 'fx', label: 'Exchange rates' },
    ],
  },
  {
    label: 'System',
    sections: [
      { value: 'audit', label: 'Audit log' },
      { value: 'retention', label: 'Data retention' },
      { value: 'system', label: 'Background jobs' },
    ],
  },
  {
    label: 'Integrations',
    sections: [
      { value: 'email', label: 'E-mail' },
      { value: 'outbox', label: 'E-mail outbox' },
      { value: 'reporting-api', label: 'Reporting API' },
      { value: 'ai', label: 'AI assistance' },
    ],
  },
] as const;
type Section = (typeof GROUPS)[number]['sections'][number]['value'];
const SECTIONS = GROUPS.flatMap((g) => g.sections as readonly { value: Section; label: string }[]);

// Release 4 (E1): each section is its own chunk, loaded when it is opened (Settings was the
// largest page chunk; most visits open one or two sections).
const reference = () => import('./ReferenceSections');
const masterData = () => import('./MasterDataSections');
const flow = () => import('./FlowSections');
const system = () => import('./SystemSection');
const integrations = () => import('./IntegrationSections');
const DocumentList = lazyPage(() => import('../documents/DocumentList').then((m) => m.DocumentList));
const DocumentDetail = lazyPage(() => import('../documents/DocumentDetail').then((m) => m.DocumentDetail));

const BODIES: Record<Section, ComponentType> = {
  general: lazyPage(() => import('./GeneralSection').then((m) => m.GeneralSection)),
  sites: lazyPage(() => reference().then((m) => m.SitesSection)),
  users: lazyPage(() => import('./UsersSection').then((m) => m.UsersSection)),
  items: lazyPage(() => masterData().then((m) => m.ItemsSection)),
  'product-types': lazyPage(() => reference().then((m) => m.ProductTypesSection)),
  suppliers: lazyPage(() => reference().then((m) => m.SuppliersSection)),
  customers: lazyPage(() => import('./CustomersSection').then((m) => m.CustomersSection)),
  'data-sync': lazyPage(() => masterData().then((m) => m.DataSyncSection)),
  'power-bi': lazyPage(() => masterData().then((m) => m.PowerBiSection)),
  'inspection-types': lazyPage(() => reference().then((m) => m.InspectionTypesSection)),
  documents: DocumentsSection,
  defects: lazyPage(() => reference().then((m) => m.DefectsSection)),
  capa: lazyPage(() => import('./CapaSection').then((m) => m.CapaSection)),
  approvals: lazyPage(() => flow().then((m) => m.ApprovalsSection)),
  switching: lazyPage(() => flow().then((m) => m.SwitchingSection)),
  'ncr-board': lazyPage(() => flow().then((m) => m.NcrBoardSection)),
  'self-inspection': lazyPage(() => import('./SelfInspectionSection').then((m) => m.SelfInspectionSection)),
  orders: lazyPage(() => import('./OrdersSection').then((m) => m.OrdersSection)),
  fx: lazyPage(() => reference().then((m) => m.FxSection)),
  audit: lazyPage(() => import('./AuditSection').then((m) => m.AuditSection)),
  retention: lazyPage(() => import('./RetentionSection').then((m) => m.RetentionSection)),
  outbox: lazyPage(() => system().then((m) => m.OutboxSection)),
  system: lazyPage(() => system().then((m) => m.SystemSection)),
  email: lazyPage(() => integrations().then((m) => m.EmailSection)),
  'reporting-api': lazyPage(() => integrations().then((m) => m.ReportingSection)),
  ai: lazyPage(() => integrations().then((m) => m.AiSection)),
};

/** Shown in the section's place while its chunk loads (the menu stays). */
function SectionLoading() {
  return (
    <Card pad>
      <SkeletonRows rows={4} />
    </Card>
  );
}

/** Release 4 (D1): the library, or one document when the address has its id. */
function DocumentsSection() {
  const { id } = useParams();
  return id ? <DocumentDetail /> : <DocumentList />;
}

/**
 * Admin settings: reference data and system. The admin screens are in English for now (DECISIONS.md).
 * Release 4 (D1): QC managers and management see only Settings › Documents, which is translated.
 */
export function Settings() {
  const me = useMe();
  const t = useT();
  const navigate = useNavigate();
  const perms = permissions(me);
  const params = useParams();
  const section = params.section ?? (params.id || !perms.canSeeSettings ? 'documents' : 'general');

  if (!perms.canSeeSettings && perms.canSeeDocuments) {
    if (section !== 'documents') return <NotFound />;
    return (
      <div className="page">
        <header className="page-head page-head--stack">
          <h1 className="h1">{t('nav.settings')}</h1>
        </header>
        <div className="settings-body settings-body--solo">
          <Suspense fallback={<SectionLoading />}>
            <DocumentsSection />
          </Suspense>
        </div>
      </div>
    );
  }
  if (!perms.canSeeSettings) {
    return (
      <div className="page">
        <Card pad>
          <EmptyState icon="gear" title="Administrators only" text="Ask the QC department if you need access." />
        </Card>
      </div>
    );
  }
  const current = SECTIONS.find((s) => s.value === section)?.value;
  if (!current) return <NotFound />;
  const Body = BODIES[current];

  return (
    <div className="page">
      <header className="page-head page-head--stack">
        <h1 className="h1">{t('nav.settings')}</h1>
      </header>
      <div className="settings-layout">
        <nav className="settings-menu hide-phone" aria-label="Settings sections">
          {GROUPS.map((g) => (
            <div key={g.label} className="settings-menu__group">
              <span className="settings-menu__heading">{g.label}</span>
              {g.sections.map((s) => (
                <Link key={s.value} to={`/settings/${s.value}`} className="settings-menu__link" aria-current={s.value === current ? 'page' : undefined}>
                  {s.label}
                </Link>
              ))}
            </div>
          ))}
        </nav>
        <div className="settings-picker show-phone">
          <Select
            aria-label="Settings section"
            options={GROUPS.flatMap((g) => g.sections.map((s) => ({ value: s.value, label: `${g.label} › ${s.label}` })))}
            value={current}
            onChange={(e) => navigate(`/settings/${e.target.value}`)}
          />
        </div>
        <div className="settings-body">
          <Suspense fallback={<SectionLoading />}>
            <Body />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
