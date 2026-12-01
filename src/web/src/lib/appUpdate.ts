// App updates without a refresh button. Saved to the home screen (iPhone, iPad, Android), the app
// has no address bar and no reload; iOS keeps it frozen in memory and resumes the page that was
// already loaded, so a deployment is not seen until the system happens to end the app. The build
// writes its id into the bundle (__BUILD_ID__) and into /version.json (vite.config.ts); this
// compares the two when the app comes back to the screen, gets the focus, goes online, on a
// route change and every 15 minutes while visible, at most once a minute.
//
// A newer build reloads the page at once when that cannot lose anything: the app was just opened
// or resumed, or the user moved to another page, and no text field has the focus, no dialog is
// open, no change is being saved and no page reports unsaved changes. Otherwise a small notice
// offers "Update now" and the reload waits for the next page change or the next resume.
// Inspection answers save on their own (choices at once, text and numbers when the field is
// left), so a resume without a focused field is safe there too.
//
// Loop guard, shared with the chunk reload in lazyPage.ts: at most one automatic reload a minute,
// and only one per new build id; if the page still runs the old build after that reload (a
// cache in the way), only the notice is shown.
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { RELOAD_KEY, RELOAD_WINDOW_MS } from './lazyPage';
import { sessionStore, type SafeStore } from './storage';

export const VERSION_URL = '/version.json';
export const CHECK_THROTTLE_MS = 60_000;
export const CHECK_INTERVAL_MS = 15 * 60_000;
/** The build id the last automatic reload was for. */
const RELOAD_FOR_KEY = 'dafa.update-reload';

/**
 * Why a check runs. `resume` and `route` may reload at once; `interval` and `online` fire while
 * someone may be reading the page, so they only show the notice (the reload follows at the next
 * page change or resume).
 */
export type CheckReason = 'start' | 'resume' | 'route' | 'interval' | 'online';

export interface UpdateHost {
  currentBuild: string;
  now(): number;
  /** The deployed build id, or null when it could not be read (offline, no file, not JSON). */
  fetchBuild(): Promise<string | null>;
  /** True while reloading could lose the user's input. */
  isBusy(): boolean;
  store: Pick<SafeStore, 'get' | 'set'>;
  reload(): void;
}

export interface UpdateState {
  /** A newer build is deployed and this page has not reloaded to it. */
  available: boolean;
}

export interface UpdateChecker {
  check(reason: CheckReason): Promise<void>;
  /** The user pressed "Update now". */
  updateNow(): void;
  getState(): UpdateState;
  subscribe(listener: () => void): () => void;
}

export function createUpdateChecker(host: UpdateHost): UpdateChecker {
  let lastCheck = Number.NEGATIVE_INFINITY;
  let latest: string | null = null;
  let state: UpdateState = { available: false };
  const listeners = new Set<() => void>();
  let running: Promise<void> | null = null;

  const setAvailable = (available: boolean) => {
    if (state.available === available) return;
    state = { available };
    listeners.forEach((l) => l());
  };

  /** Starts one automatic reload, unless the loop guard says no. */
  const autoReload = (target: string): boolean => {
    const { store } = host;
    const last = Number(store.get(RELOAD_KEY) ?? 0);
    if (last && host.now() - last < RELOAD_WINDOW_MS) return false;
    if (store.get(RELOAD_FOR_KEY) === target) return false;
    // Without storage the reload could not be remembered and might repeat: the notice instead.
    if (store.set(RELOAD_KEY, String(host.now())) === false) return false;
    store.set(RELOAD_FOR_KEY, target);
    host.reload();
    return true;
  };

  const apply = (reason: CheckReason) => {
    if (!latest) return;
    const mayReload = reason === 'start' || reason === 'resume' || reason === 'route';
    if (mayReload && !host.isBusy() && autoReload(latest)) return;
    setAvailable(true);
  };

  const check = async (reason: CheckReason): Promise<void> => {
    // Events that fire together (visibilitychange, pageshow, focus) share one request.
    if (running) return running.then(() => apply(reason));
    if (host.now() - lastCheck < CHECK_THROTTLE_MS) {
      // Already known to be out of date: a page change or resume may still apply it.
      apply(reason);
      return;
    }
    lastCheck = host.now();
    running = (async () => {
      // A failed check is silent: the next one tries again.
      const build = await host.fetchBuild().catch(() => null);
      if (build) latest = build === host.currentBuild ? null : build;
      if (!latest) setAvailable(false);
      apply(reason);
    })().finally(() => {
      running = null;
    });
    return running;
  };

  return {
    check,
    updateNow() {
      host.store.set(RELOAD_KEY, String(host.now()));
      if (latest) host.store.set(RELOAD_FOR_KEY, latest);
      host.reload();
    },
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

// ---------- In the browser ----------

const TEXT_INPUT = /^(text|search|email|number|tel|url|password|date|datetime-local|time|month|week)$/;
const unsaved = new Set<symbol>();

/** True while a text field has the focus, a dialog is open, a change is being saved or a page has unsaved changes. */
export function pageIsBusy(doc: Document = document, saving: () => boolean = () => false): boolean {
  if (unsaved.size > 0 || saving()) return true;
  if (doc.querySelector('[aria-modal="true"]')) return true;
  const el = doc.activeElement as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return tag === 'INPUT' && TEXT_INPUT.test((el as HTMLInputElement).type || 'text');
}

/** A page with its own unsaved changes (an editor with a Save button): no automatic reload while `dirty`. */
export function useUnsavedChanges(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return;
    const token = Symbol('unsaved');
    unsaved.add(token);
    return () => {
      unsaved.delete(token);
    };
  }, [dirty]);
}

async function fetchDeployedBuild(): Promise<string | null> {
  const res = await fetch(`${VERSION_URL}?t=${Date.now()}`, { cache: 'no-store', credentials: 'same-origin' });
  // Before the first release with this file the server answers with index.html: not JSON.
  if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return null;
  const body = (await res.json()) as { build?: unknown };
  return typeof body.build === 'string' && body.build ? body.build : null;
}

let active: UpdateChecker | null = null;

/** Starts the checks in the browser (production builds only; main.tsx). */
export function startAppUpdates(options: { isSaving?: () => boolean } = {}): UpdateChecker | null {
  if (active) return active;
  if (import.meta.env.DEV || import.meta.env.MODE === 'test' || typeof window === 'undefined' || typeof fetch === 'undefined') return null;
  const checker = createUpdateChecker({
    currentBuild: __BUILD_ID__,
    now: () => Date.now(),
    fetchBuild: fetchDeployedBuild,
    isBusy: () => pageIsBusy(document, options.isSaving),
    store: sessionStore,
    reload: () => window.location.reload(),
  });
  active = checker;
  const visible = () => document.visibilityState !== 'hidden';
  document.addEventListener('visibilitychange', () => {
    if (visible()) void checker.check('resume');
  });
  // Back from the back-forward cache (persisted) or shown again.
  window.addEventListener('pageshow', () => void checker.check('resume'));
  window.addEventListener('focus', () => void checker.check('resume'));
  window.addEventListener('online', () => void checker.check('online'));
  window.setInterval(() => {
    if (visible()) void checker.check('interval');
  }, CHECK_INTERVAL_MS);
  void checker.check('start');
  return checker;
}

/** For the shell: whether to show the notice, and a check on every page change. */
export function useAppUpdate(pathname: string): { available: boolean; updateNow: () => void } {
  const state = useSyncExternalStore(
    (l) => active?.subscribe(l) ?? (() => undefined),
    () => active?.getState().available ?? false,
  );
  // Not on the first render: the start check already ran.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    void active?.check('route');
  }, [pathname]);
  return { available: state, updateNow: () => active?.updateNow() };
}

/** Tests only: forget the running checker. */
export function resetAppUpdatesForTests(checker: UpdateChecker | null = null): void {
  active = checker;
  unsaved.clear();
}
