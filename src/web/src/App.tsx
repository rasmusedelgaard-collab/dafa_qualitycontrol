import { Suspense, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Route, Routes } from 'react-router-dom';
import { ApiError } from './api/api';
import type { DevConfig } from './api/types';
import { qk, SessionProvider, useApi, useLookupsQuery, useMeQuery } from './app/context';
import { browser, isInsecurePage, secureUrl } from './app/signin';
import { DevSignIn, EntraSignIn, NoAccess, Splash, StartError } from './app/SignIn';
import { RouteErrorBoundary } from './components';
import { browserLanguage, I18nProvider } from './i18n';
import { lazyPage } from './lib/lazyPage';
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
const Settings = lazyPage(() => import('./pages/settings/Settings').then((m) => m.Settings));

function SignedOutApp() {
  const api = useApi();
  const config = useQuery({ queryKey: qk.devConfig, queryFn: () => api.getDevConfig(), retry: false, staleTime: Infinity, networkMode: 'always' });
  const me = useMeQuery();
  const lookups = useLookupsQuery(!!me.data);

  // The session cookie is `Secure`: on plain http nobody can sign in, so move to https first.
  const toHttps = config.data?.httpsRequired === true && isInsecurePage();
  useEffect(() => {
    if (toHttps) browser.replace(secureUrl());
  }, [toHttps]);

  if (toHttps || me.isLoading) return <Splash />;
  if (me.isError || !me.data) {
    if (me.error instanceof ApiError && (me.error.status === 401 || me.error.status === 403)) {
      if (config.isLoading) return <Splash />;
      const mode: DevConfig = config.data ?? { authMode: 'Dev', accessCodeRequired: false };
      if (mode.authMode === 'Entra') return me.error.status === 403 ? <NoAccess onRetry={() => void me.refetch()} /> : <EntraSignIn />;
      return <DevSignIn config={mode} />;
    }
    return <StartError text="The server did not answer. Check your connection and try again." onRetry={() => void me.refetch()} />;
  }
  if (lookups.isError) return <StartError text="The reference data could not be loaded." onRetry={() => void lookups.refetch()} />;
  if (!lookups.data) return <Splash />;

  return (
    // Keyed on the user: switching demo user rebuilds the shell, navigation and every page.
    <I18nProvider language={me.data.language}>
      <SessionProvider key={me.data.id} me={me.data} lookups={lookups.data}>
        <Suspense fallback={<Splash />}>
          <RouteErrorBoundary>
            <Routes>
              <Route element={<AppShell />}>
                <Route index element={<Home />} />
                <Route path="/profile" element={<Profile />} />
                <Route path="/settings" element={<Settings />} />
                <Route path="/settings/:section" element={<Settings />} />
                <Route path="/inspect/new" element={<NewInspection />} />
                <Route path="/inspections" element={<InspectionList />} />
                <Route path="/inspections/:id" element={<InspectionRun />} />
                <Route path="/approvals" element={<Approvals />} />
                <Route path="/defects" element={<DefectList />} />
                <Route path="/capa" element={<CapaList />} />
                <Route path="/capa/:id" element={<CapaDetail />} />
                <Route path="/dashboards" element={<Dashboards />} />
                <Route path="/dashboards/copq" element={<Copq />} />
                <Route path="/dashboards/suppliers" element={<Suppliers />} />
                <Route path="/dashboards/suppliers/:id" element={<SupplierDetail />} />
                <Route path="/templates" element={<TemplateList />} />
                <Route path="/templates/:id" element={<TemplateEditor />} />
                <Route path="*" element={<NotFound />} />
              </Route>
            </Routes>
          </RouteErrorBoundary>
        </Suspense>
      </SessionProvider>
    </I18nProvider>
  );
}

export function App() {
  // Before sign-in the screens follow the browser language; after sign-in the user's own.
  return (
    <I18nProvider language={browserLanguage()}>
      <SignedOutApp />
    </I18nProvider>
  );
}
