import { Suspense, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { ApiError } from './api/api';
import type { DevConfig } from './api/types';
import { qk, SessionProvider, useApi, useLookupsQuery, useMeQuery } from './app/context';
import { browser, isInsecurePage, secureUrl } from './app/signin';
import { DevSignIn, EntraSignIn, NoAccess, Splash, StartError } from './app/SignIn';
import { InvitePage } from './app/Invite';
import { RouteErrorBoundary } from './components';
import { browserLanguage, I18nProvider, useT } from './i18n';
import { lazyPage } from './lib/lazyPage';
import { applyTheme, readStoredTheme } from './lib/theme';
import { Home } from './pages/Home';
import { NotFound } from './pages/NotFound';
import { AppShell } from './shell/AppShell';

// Split by route: Home loads with the shell, everything else on demand.
const Profile = lazyPage(() => import('./pages/Profile').then((m) => m.Profile));
const TemplateList = lazyPage(() => import('./pages/templates/TemplateList').then((m) => m.TemplateList));
const TemplateEditor = lazyPage(() => import('./pages/templates/TemplateEditor').then((m) => m.TemplateEditor));
const NewInspection = lazyPage(() => import('./pages/inspect/NewInspection').then((m) => m.NewInspection));
const InspectionList = lazyPage(() => import('./pages/inspect/InspectionList').then((m) => m.InspectionList));
const InspectionRun = lazyPage(() => import('./pages/inspect/InspectionRun').then((m) => m.InspectionRun));
const Approvals = lazyPage(() => import('./pages/inspect/Approvals').then((m) => m.Approvals));
const DefectList = lazyPage(() => import('./pages/defects/DefectList').then((m) => m.DefectList));
const CapaList = lazyPage(() => import('./pages/capa/CapaList').then((m) => m.CapaList));
const CapaDetail = lazyPage(() => import('./pages/capa/CapaDetail').then((m) => m.CapaDetail));
const Dashboards = lazyPage(() => import('./pages/dashboards/Dashboards').then((m) => m.Dashboards));
const Copq = lazyPage(() => import('./pages/dashboards/Copq').then((m) => m.Copq));
const Suppliers = lazyPage(() => import('./pages/dashboards/Suppliers').then((m) => m.Suppliers));
const SupplierDetail = lazyPage(() => import('./pages/dashboards/SupplierDetail').then((m) => m.SupplierDetail));
const NcrList = lazyPage(() => import('./pages/flow/NcrList').then((m) => m.NcrList));
const NcrDetail = lazyPage(() => import('./pages/flow/NcrDetail').then((m) => m.NcrDetail));
const ConcessionList = lazyPage(() => import('./pages/flow/Concessions').then((m) => m.ConcessionList));
const ConcessionDetail = lazyPage(() => import('./pages/flow/Concessions').then((m) => m.ConcessionDetail));
const ComplaintList = lazyPage(() => import('./pages/records/ComplaintList').then((m) => m.ComplaintList));
const ComplaintDetail = lazyPage(() => import('./pages/records/ComplaintDetail').then((m) => m.ComplaintDetail));
const SelfInspectionList = lazyPage(() => import('./pages/records/SelfInspections').then((m) => m.SelfInspectionList));
const SelfInspectionDetail = lazyPage(() => import('./pages/records/SelfInspections').then((m) => m.SelfInspectionDetail));
// Round 3, batch A: the full search results and the order pages the search opens.
const SearchPage = lazyPage(() => import('./pages/search/SearchPage').then((m) => m.SearchPage));
const OrderList = lazyPage(() => import('./pages/orders/Orders').then((m) => m.OrderList));
const OrderDetail = lazyPage(() => import('./pages/orders/Orders').then((m) => m.OrderDetail));
const Settings = lazyPage(() => import('./pages/settings/Settings').then((m) => m.Settings));
// Supplier users (R3): their own, reduced set of pages on the same addresses.
const SupplierHome = lazyPage(() => import('./pages/supplier/SupplierHome').then((m) => m.SupplierHome));
const SupplierInspectionList = lazyPage(() => import('./pages/supplier/SupplierInspections').then((m) => m.SupplierInspectionList));
const SupplierInspectionDetail = lazyPage(() => import('./pages/supplier/SupplierInspections').then((m) => m.SupplierInspectionDetail));
const SupplierDefectList = lazyPage(() => import('./pages/supplier/SupplierDefects').then((m) => m.SupplierDefectList));
const SupplierCapaList = lazyPage(() => import('./pages/supplier/SupplierCapas').then((m) => m.SupplierCapaList));
const SupplierCapaDetail = lazyPage(() => import('./pages/supplier/SupplierCapas').then((m) => m.SupplierCapaDetail));
const SupplierNcrList = lazyPage(() => import('./pages/supplier/SupplierNcrs').then((m) => m.SupplierNcrList));
const SupplierNcrDetail = lazyPage(() => import('./pages/supplier/SupplierNcrs').then((m) => m.SupplierNcrDetail));
const SupplierDocumentList = lazyPage(() => import('./pages/supplier/SupplierDocuments').then((m) => m.SupplierDocumentList));
const SupplierSelfInspectionList = lazyPage(() => import('./pages/supplier/SupplierSelfInspections').then((m) => m.SupplierSelfInspectionList));
const SupplierSelfInspectionDetail = lazyPage(() => import('./pages/supplier/SupplierSelfInspections').then((m) => m.SupplierSelfInspectionDetail));

/**
 * A supplier user gets the supplier pages on the same addresses as DAFA users (/inspections/:id,
 * /capa/:id), so links in notifications work for everyone. Every other address is "not found";
 * the API refuses the internal endpoints anyway.
 */
function SupplierRoutes() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<SupplierHome />} />
        <Route path="/profile" element={<Profile />} />
        <Route path="/inspections" element={<SupplierInspectionList />} />
        <Route path="/inspections/:id" element={<SupplierInspectionDetail />} />
        <Route path="/defects" element={<SupplierDefectList />} />
        <Route path="/capa" element={<SupplierCapaList />} />
        <Route path="/capa/:id" element={<SupplierCapaDetail />} />
        <Route path="/ncr" element={<SupplierNcrList />} />
        <Route path="/ncr/:id" element={<SupplierNcrDetail />} />
        <Route path="/documents" element={<SupplierDocumentList />} />
        <Route path="/self-inspections" element={<SupplierSelfInspectionList />} />
        <Route path="/self-inspections/:id" element={<SupplierSelfInspectionDetail />} />
        <Route path="/search" element={<SearchPage />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

function SignedOutApp() {
  const api = useApi();
  const t = useT();
  const config = useQuery({
    queryKey: qk.devConfig,
    queryFn: () => api.getDevConfig(),
    retry: false,
    staleTime: Infinity,
    networkMode: 'always',
  });
  const me = useMeQuery();
  const lookups = useLookupsQuery(!!me.data);
  const { pathname } = useLocation();

  // The session cookie is `Secure`: on plain http nobody can sign in, so move to https first.
  const toHttps = config.data?.httpsRequired === true && isInsecurePage();
  useEffect(() => {
    if (toHttps) browser.replace(secureUrl());
  }, [toHttps]);
  // The user's theme follows them from device to device; this browser keeps a copy for the next start.
  const theme = me.data?.theme;
  useEffect(() => {
    if (theme && theme !== readStoredTheme()) applyTheme(theme);
  }, [theme]);

  if (toHttps) return <Splash />;
  // The invitation link works whether or not someone is signed in in this browser.
  if (pathname === '/invite') return config.isLoading ? <Splash /> : <InvitePage config={config.data ?? { authMode: 'Dev', accessCodeRequired: false }} />;
  if (me.isLoading) return <Splash />;
  if (me.isError || !me.data) {
    if (me.error instanceof ApiError && (me.error.status === 401 || me.error.status === 403)) {
      if (config.isLoading) return <Splash />;
      const mode: DevConfig = config.data ?? {
        authMode: 'Dev',
        accessCodeRequired: false,
      };
      if (mode.authMode === 'Entra') return me.error.status === 403 ? <NoAccess onRetry={() => void me.refetch()} /> : <EntraSignIn supplierSignIn={!!mode.supplierSignIn} />;
      return <DevSignIn config={mode} />;
    }
    return <StartError text={t('start.noServer')} onRetry={() => void me.refetch()} />;
  }
  if (lookups.isError) return <StartError text={t('start.noLookups')} onRetry={() => void lookups.refetch()} />;
  if (!lookups.data) return <Splash />;

  return (
    // Keyed on the user: switching demo user rebuilds the shell, navigation and every page.
    <I18nProvider language={me.data.language} fallback={<Splash />} remember>
      <SessionProvider key={me.data.id} me={me.data} lookups={lookups.data}>
        <Suspense fallback={<Splash />}>
          <RouteErrorBoundary>
            {me.data.isExternal ? (
              <SupplierRoutes />
            ) : (
              <Routes>
                <Route element={<AppShell />}>
                  <Route index element={<Home />} />
                  <Route path="/profile" element={<Profile />} />
                  <Route path="/settings" element={<Settings />} />
                  <Route path="/settings/:section" element={<Settings />} />
                  <Route path="/settings/documents/:id" element={<Settings />} />
                  <Route path="/inspect/new" element={<NewInspection />} />
                  <Route path="/inspections" element={<InspectionList />} />
                  <Route path="/inspections/:id" element={<InspectionRun />} />
                  <Route path="/approvals" element={<Approvals />} />
                  <Route path="/defects" element={<DefectList />} />
                  <Route path="/capa" element={<CapaList />} />
                  <Route path="/capa/:id" element={<CapaDetail />} />
                  <Route path="/ncr" element={<NcrList />} />
                  <Route path="/ncr/:id" element={<NcrDetail />} />
                  <Route path="/concessions" element={<ConcessionList />} />
                  <Route path="/concessions/:id" element={<ConcessionDetail />} />
                  <Route path="/complaints" element={<ComplaintList />} />
                  <Route path="/complaints/:id" element={<ComplaintDetail />} />
                  <Route path="/self-inspections" element={<SelfInspectionList />} />
                  <Route path="/self-inspections/:id" element={<SelfInspectionDetail />} />
                  <Route path="/search" element={<SearchPage />} />
                  <Route path="/orders" element={<OrderList />} />
                  <Route path="/orders/:id" element={<OrderDetail />} />
                  <Route path="/dashboards" element={<Dashboards />} />
                  <Route path="/dashboards/copq" element={<Copq />} />
                  <Route path="/suppliers" element={<Suppliers />} />
                  <Route path="/suppliers/:id" element={<SupplierDetail />} />
                  <Route path="/dashboards/suppliers" element={<MovedSuppliers />} />
                  <Route path="/dashboards/suppliers/:id" element={<MovedSuppliers />} />
                  <Route path="/templates" element={<TemplateList />} />
                  <Route path="/templates/:id" element={<TemplateEditor />} />
                  <Route path="*" element={<NotFound />} />
                </Route>
              </Routes>
            )}
          </RouteErrorBoundary>
        </Suspense>
      </SessionProvider>
    </I18nProvider>
  );
}

export function App() {
  // Before sign-in the screens follow the browser language; after sign-in the user's own.
  return (
    <I18nProvider language={browserLanguage()} fallback={<Splash />}>
      <SignedOutApp />
    </I18nProvider>
  );
}

/** Suppliers moved out of Dashboards (Release 4): old links and bookmarks still work. */
function MovedSuppliers() {
  const { id } = useParams();
  const { search } = useLocation();
  return <Navigate replace to={`/suppliers${id ? `/${encodeURIComponent(id)}` : ''}${search}`} />;
}
