import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../App';
import { createMockApi } from '../api/mock/mockApi';
import { ApiProvider } from '../app/context';
import { ToastProvider } from '../components';

/** Renders the whole app against a fresh mock API at the given path. */
export function renderApp(path = '/', api = createMockApi()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <ApiProvider api={api}>
        <ToastProvider>
          <MemoryRouter initialEntries={[path]}>
            <App />
          </MemoryRouter>
        </ToastProvider>
      </ApiProvider>
    </QueryClientProvider>,
  );
  return { ...view, api };
}

export const USERS = {
  admin: '0a000000-0000-4000-8000-000000000008',
  inspectorDk: '0a000000-0000-4000-8000-000000000002',
  managerDk: '0a000000-0000-4000-8000-000000000001',
  inspectorPl: '0a000000-0000-4000-8000-000000000005',
  management: '0a000000-0000-4000-8000-000000000009',
  production: '0a000000-0000-4000-8000-000000000003',
} as const;
