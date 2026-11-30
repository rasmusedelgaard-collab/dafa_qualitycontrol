import { Link, useNavigate, useParams } from 'react-router-dom';
import { permissions, useMe } from '../../app/context';
import { Card, EmptyState, Select } from '../../components';
import { useT } from '../../i18n';
import { NotFound } from '../NotFound';
import { DefectsSection, FxSection, InspectionTypesSection, ProductTypesSection, SitesSection, SuppliersSection } from './ReferenceSections';
import { OrdersSection } from './OrdersSection';
import { CapaSection } from './CapaSection';
import { ApprovalsSection, NcrBoardSection, SwitchingSection } from './FlowSections';
import { OutboxSection, SystemSection } from './SystemSection';
import { AiSection, EmailSection, ReportingSection } from './IntegrationSections';
import { AuditSection } from './AuditSection';
import { RetentionSection } from './RetentionSection';
import { UsersSection } from './UsersSection';
import { GeneralSection } from './GeneralSection';
import { DataSyncSection, ItemsSection, PowerBiSection } from './MasterDataSections';
import { SelfInspectionSection } from './SelfInspectionSection';
import { DocumentList } from '../documents/DocumentList';
import { DocumentDetail } from '../documents/DocumentDetail';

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

const BODIES: Record<Section, () => React.ReactElement> = {
  general: GeneralSection,
  sites: SitesSection,
  users: UsersSection,
  items: ItemsSection,
  'product-types': ProductTypesSection,
  suppliers: SuppliersSection,
  'data-sync': DataSyncSection,
  'power-bi': PowerBiSection,
  'inspection-types': InspectionTypesSection,
  documents: DocumentsSection,
  defects: DefectsSection,
  capa: CapaSection,
  approvals: ApprovalsSection,
  switching: SwitchingSection,
  'ncr-board': NcrBoardSection,
  'self-inspection': SelfInspectionSection,
  orders: OrdersSection,
  fx: FxSection,
  audit: AuditSection,
  retention: RetentionSection,
  outbox: OutboxSection,
  system: SystemSection,
  email: EmailSection,
  'reporting-api': ReportingSection,
  ai: AiSection,
};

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
          <DocumentsSection />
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
          <Body />
        </div>
      </div>
    </div>
  );
}
