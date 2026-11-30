import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import type { DevConfig } from '../api/types';
import { Button, Card, Field, SkeletonRows, TextInput } from '../components';
import { useT } from '../i18n';
import { errorMessage } from '../lib/errors';
import { BrandMark } from '../shell/Brand';
import { useApi, useSessionActions } from './context';
import { markSignedOut, readAccessCode, storeAccessCode, supplierInviteUrl, supplierLoginUrl } from './signin';

/**
 * The page behind the link in the invitation e-mail (/invite?token=...). Entra mode: continue to
 * Microsoft Entra External ID, where the supplier creates the password for the invited address
 * (forgot-password and lockout are External ID's). Dev mode (test site): accept and sign in as the
 * invited supplier user. Every unusable link shows the same message.
 */
export function InvitePage({ config }: { config: DevConfig }) {
  const t = useT();
  const api = useApi();
  const navigate = useNavigate();
  const session = useSessionActions();
  const params = new URLSearchParams(useLocation().search);
  const token = params.get('token') ?? '';
  const failed = params.get('error') !== null;
  const [code, setCode] = useState(() => readAccessCode() ?? '');
  const info = useQuery({ queryKey: ['invitation', token], queryFn: () => api.checkInvitation(token), enabled: !!token && !failed, retry: false, networkMode: 'always' });
  const accept = useMutation({
    mutationFn: () => api.acceptInvitation(token, code.trim() || undefined),
    networkMode: 'always',
    onSuccess: (me) => {
      if (code.trim()) storeAccessCode(code.trim());
      markSignedOut(false);
      session.signedIn(me);
      navigate('/', { replace: true });
    },
  });

  const invalid = failed || !token || (info.isSuccess && !info.data.valid);
  const entra = config.authMode === 'Entra';
  const i = info.data;

  return (
    <div className="center-page">
      <Card className="center-card">
        <div className="brand" style={{ padding: 0 }}>
          <BrandMark />
        </div>
        {invalid ? (
          <>
            <h1 className="h2">{t('invite.invalid')}</h1>
            <p className="secondary" role="alert">
              {t('invite.invalidText')}
            </p>
            {entra && config.supplierSignIn ? (
              <a className="btn btn--secondary btn--block" href={supplierLoginUrl('/')}>
                {t('invite.signIn')}
              </a>
            ) : null}
          </>
        ) : info.isLoading ? (
          <SkeletonRows rows={3} label={t('invite.checking')} />
        ) : info.isError ? (
          <p className="secondary" role="alert">
            {errorMessage(info.error, t('error.generic'))}
          </p>
        ) : i ? (
          <>
            <h1 className="h2">{t('invite.title')}</h1>
            <p>
              <strong>{i.name}</strong>
              <br />
              <span className="secondary">
                {i.supplierName} · {i.email}
              </span>
            </p>
            <p className="secondary">{t('invite.intro', { supplier: i.supplierName ?? '' })}</p>
            {entra ? (
              <>
                <a className="btn btn--block" href={supplierInviteUrl(token)}>
                  {t('invite.continue')}
                </a>
                <p className="caption">{t('invite.entraHelp', { email: i.email ?? '' })}</p>
              </>
            ) : (
              <form
                className="stack"
                style={{ gap: 14 }}
                noValidate
                onSubmit={(e) => {
                  e.preventDefault();
                  accept.mutate();
                }}
              >
                {config.accessCodeRequired ? (
                  <Field label={t('signin.accessCode')} hint={t('signin.accessCodeHelp')}>
                    {(p) => <TextInput {...p} type="password" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} />}
                  </Field>
                ) : null}
                {accept.isError ? (
                  <p className="signin-error" role="alert">
                    {errorMessage(accept.error, t('error.generic'))}
                  </p>
                ) : null}
                <Button type="submit" block loading={accept.isPending}>
                  {t('invite.accept')}
                </Button>
                <p className="caption">{t('invite.devHelp')}</p>
              </form>
            )}
          </>
        ) : null}
      </Card>
    </div>
  );
}
