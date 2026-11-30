import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '../api/api';
import type { DevConfig } from '../api/types';
import { qk, useApi, useSessionActions } from './context';
import { SignInHelp } from './SignInHelp';
import { browser, currentPath, entraLoginUrl, isInsecurePage, isSignedOut, markSignedOut, readAccessCode, redirectedRecently, secureUrl, SessionNotKeptError, signInAsDemoUser, signInFailure, supplierLoginUrl, storeAccessCode, takeSignInNotice } from './signin';
import { errorMessage, isThrottled } from '../lib/errors';
import { Avatar, Button, Card, ErrorState, Field, Icon, Skeleton, SkeletonRows, TextInput, useToast } from '../components';
import { BrandMark } from '../shell/Brand';
import { useT } from '../i18n';

export function Splash() {
  const t = useT();
  return (
    <div className="center-page" role="status" aria-label={t('start.loading')}>
      <div className="stack" style={{ gap: 14, alignItems: 'center' }}>
        <span className="brand__mark" aria-hidden="true">
          <Icon name="check" size={18} />
        </span>
        <Skeleton width={160} height={12} />
      </div>
    </div>
  );
}

function SignInCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="center-page">
      <Card className="center-card">
        <div className="brand" style={{ padding: 0 }}>
          <BrandMark />
        </div>
        <h1 className="h2">{title}</h1>
        {children}
        <SignInHelp />
      </Card>
    </div>
  );
}

/**
 * Entra mode: a 401 sends the browser to the API's sign-in endpoint and back to this page. When
 * suppliers can sign in too (External ID configured), the person chooses first; after a refused
 * sign-in (`?signin=failed`) the screen says so instead of redirecting again.
 */
export function EntraSignIn({ supplierSignIn = false }: { supplierSignIn?: boolean }) {
  const t = useT();
  const path = currentPath().replace(/[?&]signin=[a-z-]+/, '') || '/';
  const url = entraLoginUrl(path);
  const [looping] = useState(() => redirectedRecently());
  const [signedOut] = useState(() => isSignedOut());
  const [failure] = useState(() => signInFailure());
  const choose = supplierSignIn || failure !== null;
  useEffect(() => {
    if (!looping && !signedOut && !choose) browser.redirect(url);
  }, [looping, signedOut, choose, url]);
  const supplier = supplierSignIn ? (
    <div className="stack" style={{ gap: 6 }}>
      <a className="btn btn--secondary btn--block" href={supplierLoginUrl('/')}>
        {t('signin.supplier')}
      </a>
      <p className="caption">{t('signin.supplierHelp')}</p>
    </div>
  ) : null;
  if (choose) {
    return (
      <SignInCard title={signedOut ? t('signin.signedOut') : t('signin.title')}>
        {failure ? (
          <p className="signin-error" role="alert">
            {failure === 'supplier' ? t('signin.supplierFailed') : t('signin.failed')}
          </p>
        ) : null}
        <a className="btn btn--block" href={url}>
          {t('signin.entra')}
        </a>
        {supplier}
      </SignInCard>
    );
  }
  return (
    <SignInCard title={signedOut ? t('signin.signedOut') : looping ? t('signin.notCompleted') : t('signin.signingIn')}>
      {signedOut ? (
        <>
          <p className="secondary">{t('signin.signedOutText')}</p>
          <a className="btn btn--block" href={url}>
            {t('signin.entra')}
          </a>
        </>
      ) : looping ? (
        <>
          <p className="secondary">{t('signin.loopText')}</p>
          <a className="btn btn--block" href={url}>
            {t('signin.entra')}
          </a>
        </>
      ) : (
        <p className="secondary" role="status">
          {t('signin.redirecting')} <a href={url}>{t('signin.continue')}</a>
        </p>
      )}
    </SignInCard>
  );
}

/** Test site with a shared access code: asked once per browser tab, before the demo-user picker. */
function AccessCodeForm({ notice, onAccepted }: { notice?: string; onAccepted: (code: string) => void }) {
  const api = useApi();
  const client = useQueryClient();
  const toast = useToast();
  const t = useT();
  const [code, setCode] = useState('');
  const [typedError, setError] = useState<string>();
  const [touched, setTouched] = useState(false);
  // The notice (a remembered code that stopped working) shows until the user starts typing.
  const error = typedError ?? (touched ? undefined : notice);
  const check = useMutation({
    mutationFn: (value: string) => api.getDevUsers(value),
    networkMode: 'always',
    onSuccess: (users, value) => {
      storeAccessCode(value);
      client.setQueryData(qk.devUsers, users);
      onAccepted(value);
    },
    onError: (e) => {
      if (isThrottled(e)) setError(t('error.throttled'));
      else if (e instanceof ApiError && (e.status === 401 || e.status === 403)) setError(t('signin.codeWrong'));
      else toast.error(e);
    },
  });
  const submit = () => {
    const value = code.trim();
    if (!value) setError(t('signin.codeEmpty'));
    else check.mutate(value);
  };
  return (
    <SignInCard title={t('signin.codeTitle')}>
      <p className="secondary">{t('signin.codeHelp')}</p>
      <form
        className="stack"
        style={{ gap: 14 }}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field label={t('signin.accessCode')} error={error}>
          {(p) => (
            <TextInput
              {...p}
              type="password"
              autoComplete="off"
              autoFocus
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
                setTouched(true);
                if (typedError) setError(undefined);
              }}
            />
          )}
        </Field>
        <Button type="submit" block loading={check.isPending}>
          {t('signin.continue')}
        </Button>
      </form>
    </SignInCard>
  );
}

/**
 * The browser did not keep the session cookie: say so, and say what to do. On plain http the cause
 * is certain (the cookie is `Secure`), so the secure address is offered.
 */
function CookieNotKept() {
  const t = useT();
  const insecure = isInsecurePage();
  return (
    <div className="signin-error" role="alert">
      <strong>{t('signin.cookieLost')}</strong>{' '}
      {insecure ? (
        <>
          <span>{t('signin.insecure')}</span>
          <a className="btn btn--block" href={secureUrl()}>
            {t('signin.openSecure')}
          </a>
        </>
      ) : (
        <span>{t('signin.allowCookies')}</span>
      )}
    </div>
  );
}

/** Dev mode: pick a seeded demo user (after the access code, when the site requires one). */
export function DevSignIn({ config }: { config: DevConfig }) {
  const t = useT();
  const api = useApi();
  const client = useQueryClient();
  const session = useSessionActions();
  const [code, setCode] = useState(() => readAccessCode());
  const [notice, setNotice] = useState<string>();
  // Why this screen is showing, when a 401 brought the user back here (app/queryClient.ts).
  const [arrival] = useState(() => takeSignInNotice());
  const needsCode = config.accessCodeRequired && !code;

  // `networkMode: 'always'`: a browser that wrongly reports "offline" must not park sign-in for ever.
  const users = useQuery({ queryKey: qk.devUsers, queryFn: () => api.getDevUsers(code), retry: false, enabled: !needsCode, networkMode: 'always' });
  const login = useMutation({
    // `dev/login`, then `me` with the new cookie: the app is shown only when the session really works.
    mutationFn: (userId: string) => signInAsDemoUser(api, userId, code),
    networkMode: 'always',
    onSuccess: (me) => {
      // Show the app right away and drop anything loaded while signed out.
      markSignedOut(false);
      session.signedIn(me);
    },
  });

  // A remembered code the server no longer accepts (on the list or at sign-in): forget it and ask again.
  const refused = (e: unknown) => e instanceof ApiError && (e.status === 401 || e.status === 403);
  const rejected = config.accessCodeRequired && !!code && (refused(users.error) || refused(login.error));
  useEffect(() => {
    if (!rejected) return;
    storeAccessCode(null);
    client.removeQueries({ queryKey: qk.devUsers });
    setNotice(t('signin.codeExpired'));
    setCode(undefined);
  }, [rejected, client, t]);

  if (needsCode || rejected) {
    return (
      <AccessCodeForm
        notice={notice}
        onAccepted={(value) => {
          setNotice(undefined);
          login.reset();
          setCode(value);
        }}
      />
    );
  }

  const cookieLost = login.error instanceof SessionNotKeptError || (!login.isPending && !login.isError && arrival === 'cookie-not-kept');
  return (
    <SignInCard title={t('signin.title')}>
      {users.isLoading ? (
        <SkeletonRows rows={4} label={t('signin.loadingUsers')} />
      ) : users.isError ? (
        <p className="secondary" role="alert">
          {isThrottled(users.error) ? t('error.throttled') : t('signin.devUnavailable')}
        </p>
      ) : (
        <>
          <p className="secondary">{t('signin.pickUserHelp')}</p>
          {cookieLost ? (
            <CookieNotKept />
          ) : login.isError ? (
            <div className="signin-error" role="alert">
              <strong>{t('signin.failedTitle')}</strong>{' '}
              <span>{errorMessage(login.error, t('error.generic'), t)}</span>
            </div>
          ) : arrival === 'session-ended' && !login.isPending ? (
            <p className="signin-error" role="status">
              {t('error.sessionEnded')}
            </p>
          ) : null}
          <div className="user-list">
            {(users.data ?? []).map((u) => {
              const busy = login.isPending && login.variables === u.id;
              return (
                <button key={u.id} type="button" className="user-opt" disabled={login.isPending} aria-busy={busy || undefined} onClick={() => login.mutate(u.id)}>
                  <Avatar initials={u.initials} />
                  <span className="kv">
                    <span className="user-opt__name">{u.name}</span>
                    <span className="kv__k">{busy ? t('signin.busy') : `${u.title} · ${u.access}`}</span>
                  </span>
                  {busy ? <span className="btn__spinner user-opt__spinner" aria-hidden="true" /> : null}
                </button>
              );
            })}
          </div>
        </>
      )}
    </SignInCard>
  );
}

/** Entra mode: the person is signed in with a DAFA account that has no (active) user in the app. */
export function NoAccess({ onRetry }: { onRetry: () => void }) {
  const t = useT();
  return (
    <SignInCard title={t('signin.noAccessTitle')}>
      <p className="secondary" role="alert">
        {t('signin.noAccess')}
      </p>
      <Button variant="secondary" block onClick={onRetry}>
        {t('common.retry')}
      </Button>
    </SignInCard>
  );
}

export function StartError({ text, onRetry }: { text: string; onRetry: () => void }) {
  const t = useT();
  return (
    <div className="center-page">
      <Card className="center-card">
        <ErrorState title={t('start.title')} text={text} onRetry={onRetry} />
      </Card>
    </div>
  );
}

