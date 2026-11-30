import { Link, useNavigate, useParams } from 'react-router-dom';
import { permissions, useMe } from '../../app/context';
import { Suspense, type ComponentType } from 'react';
import { Card, EmptyState, Icon, Select, SkeletonRows, SubHeadings, type IconName } from '../../components';
import { lazyPage } from '../../lib/lazyPage';
import { useT, type MessageKey } from '../../i18n';
import { NotFound } from '../NotFound';
/**
 * The subpages, grouped as the navigation shows them (Release 4: General, Items, Data sync, Power BI and
 * E-mail outbox added; batch I: Integrations). Round 3, batch A: every group and section has a
 * plain-language title and a one-line description in all four languages (`settings.group.*`,
 * `settings.section.*`); the section bodies themselves stay English admin screens.
 */
const GROUPS = [
  { id: 'organisation', icon: 'building', sections: ['general', 'sites', 'users'] },
  { id: 'masterData', icon: 'list', sections: ['items', 'product-types', 'suppliers', 'customers', 'data-sync', 'power-bi'] },
  {
    id: 'quality',
    icon: 'clipboard',
    sections: ['inspection-types', 'documents', 'defects', 'capa', 'approvals', 'switching', 'ncr-board', 'self-inspection', 'orders', 'fx'],
  },
  { id: 'system', icon: 'gear', sections: ['audit', 'retention', 'system'] },
  { id: 'integrations', icon: 'send', sections: ['email', 'outbox', 'reporting-api', 'ai'] },
] as const satisfies readonly { id: string; icon: IconName; sections: readonly string[] }[];
type Group = (typeof GROUPS)[number];
type Section = Group['sections'][number];
const SECTIONS: readonly Section[] = GROUPS.flatMap((g) => g.sections);
const groupOf = (section: Section): Group => GROUPS.find((g) => (g.sections as readonly Section[]).includes(section))!;
const sectionTitle = (s: Section) => `settings.section.${s}` as MessageKey;
const sectionText = (s: Section) => `settings.section.${s}.text` as MessageKey;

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
  const current = SECTIONS.find((s) => s === section);
  if (!current) return <NotFound />;
  const Body = BODIES[current];
  const group = groupOf(current);

  return (
    <div className="page">
      <header className="page-head page-head--stack">
        <h1 className="h1">{t('nav.settings')}</h1>
      </header>
      <div className="settings-layout">
        <nav className="settings-menu hide-phone" aria-label={t('settings.menu')}>
          {GROUPS.map((g) => (
            <div key={g.id} className="settings-menu__group" role="group" aria-labelledby={`settings-group-${g.id}`}>
              <span className="settings-menu__heading" id={`settings-group-${g.id}`}>
                <Icon name={g.icon} size={16} stroke={2} />
                {t(`settings.group.${g.id}` as MessageKey)}
              </span>
              {g.sections.map((s) => (
                <Link key={s} to={`/settings/${s}`} className="settings-menu__link" aria-current={s === current ? 'page' : undefined}>
                  {t(sectionTitle(s))}
                </Link>
              ))}
            </div>
          ))}
        </nav>
        <div className="settings-picker show-phone">
          <Select
            aria-label={t('settings.picker')}
            options={GROUPS.flatMap((g) => g.sections.map((s) => ({ value: s, label: `${t(`settings.group.${g.id}` as MessageKey)} › ${t(sectionTitle(s))}` })))}
            value={current}
            onChange={(e) => navigate(`/settings/${e.target.value}`)}
          />
        </div>
        <div className="settings-body">
          {/* Round 3, batch A: which group, which section, and what it controls, above the section's cards. */}
          <header className="settings-head">
            <span className="settings-head__group">
              <Icon name={group.icon} size={14} stroke={2.2} />
              {t(`settings.group.${group.id}` as MessageKey)}
            </span>
            <h2 className="settings-head__title">{t(sectionTitle(current))}</h2>
            <p className="settings-head__text">{t(sectionText(current))}</p>
          </header>
          <SubHeadings>
            <Suspense fallback={<SectionLoading />}>
              <Body />
            </Suspense>
          </SubHeadings>
        </div>
      </div>
    </div>
  );
}
