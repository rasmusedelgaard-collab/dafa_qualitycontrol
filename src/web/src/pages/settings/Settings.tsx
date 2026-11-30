import { useNavigate, useParams } from 'react-router-dom';
import { permissions, useMe } from '../../app/context';
import { Card, EmptyState, Segmented } from '../../components';
import { useT } from '../../i18n';
import { NotFound } from '../NotFound';
import { DefectsSection, FxSection, InspectionTypesSection, ProductTypesSection, SitesSection, SuppliersSection } from './ReferenceSections';
import { OrdersSection } from './OrdersSection';
import { CapaSection } from './CapaSection';
import { SystemSection } from './SystemSection';
import { AuditSection } from './AuditSection';
import { RetentionSection } from './RetentionSection';
import { UsersSection } from './UsersSection';

const SECTIONS = [
  { value: 'sites', label: 'Sites and rates' },
  { value: 'users', label: 'Users' },
  { value: 'inspection-types', label: 'Inspection types' },
  { value: 'product-types', label: 'Product types' },
  { value: 'defects', label: 'Defect catalogue' },
  { value: 'suppliers', label: 'Suppliers' },
  { value: 'orders', label: 'Orders' },
  { value: 'fx', label: 'Exchange rates' },
  { value: 'capa', label: 'CAPA' },
  { value: 'audit', label: 'Audit log' },
  { value: 'retention', label: 'Data retention' },
  { value: 'system', label: 'System' },
] as const;
type Section = (typeof SECTIONS)[number]['value'];

const BODIES: Record<Section, () => React.ReactElement> = {
  sites: SitesSection,
  users: UsersSection,
  'inspection-types': InspectionTypesSection,
  'product-types': ProductTypesSection,
  defects: DefectsSection,
  suppliers: SuppliersSection,
  orders: OrdersSection,
  fx: FxSection,
  capa: CapaSection,
  audit: AuditSection,
  retention: RetentionSection,
  system: SystemSection,
};

/** Admin settings: reference data and system. The admin screens are in English for now (DECISIONS.md). */
export function Settings() {
  const me = useMe();
  const t = useT();
  const navigate = useNavigate();
  const { section = 'sites' } = useParams();

  if (!permissions(me).canSeeSettings) {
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
      <div className="settings-nav">
        <Segmented<Section>
          mode="tabs"
          ariaLabel="Settings sections"
          options={SECTIONS.map((s) => ({ value: s.value, label: s.label }))}
          value={current}
          onChange={(v) => navigate(`/settings/${v}`)}
        />
      </div>
      <Body />
    </div>
  );
}
