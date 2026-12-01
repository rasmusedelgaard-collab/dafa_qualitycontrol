import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { CHECK_THROTTLE_MS, createUpdateChecker, pageIsBusy, resetAppUpdatesForTests, useAppUpdate, useUnsavedChanges, type UpdateHost } from './appUpdate';
import { RELOAD_KEY } from './lazyPage';

function memoryStore(refuse = false) {
  const map = new Map<string, string>();
  return {
    map,
    get: (k: string) => map.get(k) ?? null,
    set: (k: string, v: string) => {
      if (refuse) return false;
      map.set(k, v);
      return true;
    },
  };
}

function setup(overrides: Partial<UpdateHost> & { deployed?: string | null; busy?: boolean; refuse?: boolean } = {}) {
  let time = 1_000_000;
  const store = memoryStore(overrides.refuse);
  const fetchBuild = vi.fn(() => Promise.resolve(overrides.deployed === undefined ? 'new' : overrides.deployed));
  const reload = vi.fn();
  const host: UpdateHost = {
    currentBuild: 'old',
    now: () => time,
    fetchBuild,
    isBusy: () => overrides.busy ?? false,
    store,
    reload,
    ...overrides,
  };
  const checker = createUpdateChecker(host);
  return { checker, host, store, fetchBuild, reload, advance: (ms: number) => (time += ms) };
}

afterEach(() => {
  resetAppUpdatesForTests();
  document.body.innerHTML = '';
});

describe('update check', () => {
  it('reloads on resume when a newer build is deployed and nothing is being edited', async () => {
    const { checker, reload, store } = setup();
    await checker.check('resume');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(store.map.get('dafa.update-reload')).toBe('new');
    expect(store.map.get(RELOAD_KEY)).toBeTruthy();
    expect(checker.getState().available).toBe(false);
  });

  it('does nothing when the deployed build is the running one', async () => {
    const { checker, reload } = setup({ deployed: 'old' });
    await checker.check('resume');
    expect(reload).not.toHaveBeenCalled();
    expect(checker.getState().available).toBe(false);
  });

  it('shows the notice instead of reloading while the user is entering data, and reloads at the next page change', async () => {
    let busy = true;
    const { checker, reload, advance } = setup({ isBusy: () => busy });
    await checker.check('resume');
    expect(reload).not.toHaveBeenCalled();
    expect(checker.getState().available).toBe(true);
    busy = false;
    advance(5_000);
    await checker.check('route');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('only shows the notice on the interval check (someone may be reading the page)', async () => {
    const { checker, reload } = setup();
    await checker.check('interval');
    expect(reload).not.toHaveBeenCalled();
    expect(checker.getState().available).toBe(true);
  });

  it('asks the server at most once a minute', async () => {
    const { checker, fetchBuild, advance } = setup({ deployed: 'old' });
    await checker.check('resume');
    advance(10_000);
    await checker.check('resume');
    await checker.check('route');
    expect(fetchBuild).toHaveBeenCalledTimes(1);
    advance(CHECK_THROTTLE_MS);
    await checker.check('resume');
    expect(fetchBuild).toHaveBeenCalledTimes(2);
  });

  it('joins a check that is still running (visibilitychange, pageshow and focus fire together)', async () => {
    const { checker, fetchBuild, reload } = setup();
    await Promise.all([checker.check('resume'), checker.check('resume'), checker.check('resume')]);
    expect(fetchBuild).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('never reloads twice for the same build (still old after the reload: notice only)', async () => {
    const { checker, reload, store, advance } = setup();
    store.map.set('dafa.update-reload', 'new');
    await checker.check('resume');
    expect(reload).not.toHaveBeenCalled();
    expect(checker.getState().available).toBe(true);
    advance(10 * CHECK_THROTTLE_MS);
    await checker.check('resume');
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not reload within a minute of another reload (shared with the chunk reload)', async () => {
    const { checker, reload, store, host } = setup();
    store.map.set(RELOAD_KEY, String(host.now() - 10_000));
    await checker.check('resume');
    expect(reload).not.toHaveBeenCalled();
    expect(checker.getState().available).toBe(true);
  });

  it('does not reload automatically when the browser refuses storage (no loop guard)', async () => {
    const { checker, reload } = setup({ refuse: true });
    await checker.check('resume');
    expect(reload).not.toHaveBeenCalled();
    expect(checker.getState().available).toBe(true);
  });

  it('is silent when the check fails or the file cannot be read', async () => {
    const failing = setup({ fetchBuild: () => Promise.reject(new TypeError('Load failed')) });
    await expect(failing.checker.check('resume')).resolves.toBeUndefined();
    expect(failing.reload).not.toHaveBeenCalled();
    expect(failing.checker.getState().available).toBe(false);
    const missing = setup({ deployed: null });
    await missing.checker.check('resume');
    expect(missing.reload).not.toHaveBeenCalled();
    expect(missing.checker.getState().available).toBe(false);
  });

  it('hides the notice again when the deployment is rolled back to the running build', async () => {
    let deployed = 'new';
    const { checker, advance } = setup({ busy: true, fetchBuild: () => Promise.resolve(deployed) });
    await checker.check('resume');
    expect(checker.getState().available).toBe(true);
    deployed = 'old';
    advance(CHECK_THROTTLE_MS);
    await checker.check('resume');
    expect(checker.getState().available).toBe(false);
  });

  it('"Update now" reloads at once', async () => {
    const { checker, reload } = setup({ busy: true });
    await checker.check('resume');
    checker.updateNow();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('pageIsBusy', () => {
  it('is busy with a focused text field, an open dialog or a save in progress', () => {
    expect(pageIsBusy(document)).toBe(false);
    const input = document.createElement('input');
    document.body.append(input);
    input.focus();
    expect(pageIsBusy(document)).toBe(true);
    input.type = 'checkbox';
    expect(pageIsBusy(document)).toBe(false);
    input.blur();
    const dialog = document.createElement('div');
    dialog.setAttribute('aria-modal', 'true');
    document.body.append(dialog);
    expect(pageIsBusy(document)).toBe(true);
    dialog.remove();
    expect(pageIsBusy(document, () => true)).toBe(true);
  });

  it('is busy while a page reports unsaved changes', () => {
    function Editor({ dirty }: { dirty: boolean }) {
      useUnsavedChanges(dirty);
      return null;
    }
    const view = render(<Editor dirty />);
    expect(pageIsBusy(document)).toBe(true);
    view.rerender(<Editor dirty={false} />);
    expect(pageIsBusy(document)).toBe(false);
  });
});

describe('useAppUpdate', () => {
  it('follows the checker and checks again on a page change', async () => {
    const { checker, fetchBuild, reload } = setup({ busy: true });
    resetAppUpdatesForTests(checker);
    function Notice({ path }: { path: string }) {
      const { available } = useAppUpdate(path);
      return <p>{available ? 'available' : 'current'}</p>;
    }
    const view = render(<Notice path="/a" />);
    expect(screen.getByText('current')).toBeInTheDocument();
    expect(fetchBuild).not.toHaveBeenCalled();
    await act(() => checker.check('resume'));
    expect(screen.getByText('available')).toBeInTheDocument();
    view.rerender(<Notice path="/b" />);
    // The page changed but the user is still busy: no reload, the notice stays.
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByText('available')).toBeInTheDocument();
  });
});
