import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { qk, useApi, useMe } from '../app/context';
import { LANGUAGES, type LanguageCode, type NotificationPreference } from '../api/types';
import { Card, CardTitle, ErrorState, Field, Pill, Select, SkeletonRows, useToast } from '../components';
import { loadLanguage, translate, useT } from '../i18n';
import { ThemeSwitch } from '../shell/ThemeSwitch';
import { channelState, groupPreferences, setChannel, type NotifyChannel } from '../lib/notificationPrefs';

export function Profile() {
  const me = useMe();
  const api = useApi();
  const t = useT();
  const toast = useToast();
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: (language: LanguageCode) => api.setLanguage(language),
    // The confirmation is in the language just chosen (this render's `t` is still the old one).
    onSuccess: async (_, language) => {
      await Promise.all([client.invalidateQueries({ queryKey: qk.me }), loadLanguage(language)]);
      toast.show(translate(language, 'common.saved'));
    },
    onError: (e) => toast.error(e),
  });
  return (
    <div className="page">
      <header className="page-head page-head--stack">
        <h1 className="h1">{t('profile.title')}</h1>
        <p className="secondary">
          {me.name} · {me.email}
        </p>
      </header>
      <Card pad>
        <CardTitle>{t('common.language')}</CardTitle>
        <Field label={t('common.language')} hint={t('profile.languageHelp')}>
          {(p) => (
            <Select
              {...p}
              value={me.language}
              disabled={save.isPending}
              onChange={(e) => save.mutate(e.target.value as LanguageCode)}
              options={LANGUAGES.map((l) => ({ value: l.code, label: l.label }))}
            />
          )}
        </Field>
        <div style={{ marginTop: 16 }}>
          <ThemeSwitch />
        </div>
        <div className="row-flex" style={{ marginTop: 12 }}>
          {me.roles.map((r) => (
            <Pill key={r} tone="blue">
              {t(`role.${r}`)}
            </Pill>
          ))}
        </div>
      </Card>
      <NotificationSettings />
    </div>
  );
}

/** A checkbox that also shows the "some" state (a header checkbox over a column). */
function TriStateCheckbox({ state, onChange }: { state: 'all' | 'none' | 'some'; onChange: (on: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = state === 'some';
  }, [state]);
  return <input ref={ref} type="checkbox" checked={state === 'all'} onChange={() => onChange(state !== 'all')} />;
}

/**
 * Release 4 (B11): in the app and/or by e-mail, per notification type that concerns the user, in
 * sections, with a checkbox per channel that switches it on or off for every type at once.
 */
function NotificationSettings() {
  const me = useMe();
  const api = useApi();
  const t = useT();
  const toast = useToast();
  const client = useQueryClient();
  const key = ['me', 'notification-preferences'] as const;
  const prefs = useQuery({ queryKey: key, queryFn: () => api.getNotificationPreferences() });
  const save = useMutation({
    mutationFn: (changed: NotificationPreference[]) => api.saveNotificationPreferences(changed),
    onMutate: (changed) => {
      // Shown at once; the server's answer replaces it.
      client.setQueryData<NotificationPreference[]>(key, (old) => old?.map((x) => changed.find((p) => p.type === x.type) ?? x));
    },
    onSuccess: (saved) => {
      client.setQueryData(key, saved);
      toast.show(t('common.saved'));
    },
    onError: (e) => {
      toast.error(e);
      void client.invalidateQueries({ queryKey: key });
    },
  });
  const all = prefs.data ?? [];
  return (
    <Card pad>
      <CardTitle>{t('profile.notifications')}</CardTitle>
      <p className="muted settings-intro">{t('profile.notificationsHelp', { email: me.email })}</p>
      {prefs.isLoading ? (
        <SkeletonRows rows={4} label={t('common.loading')} />
      ) : prefs.isError ? (
        <ErrorState onRetry={() => void prefs.refetch()} />
      ) : (prefs.data?.length ?? 0) === 0 ? (
        <p className="caption">{t('profile.notificationsNone')}</p>
      ) : (
        <>
          <div className="notify-prefs__row notify-prefs__all">
            <div className="notify-prefs__text">
              <strong>{t('profile.notifyAll')}</strong>
              <span className="caption">{t('profile.notifyAllHelp')}</span>
            </div>
            <div className="notify-prefs__channels" role="group" aria-label={t('profile.notifyAll')}>
              {(['inApp', 'email'] as NotifyChannel[]).map((channel) => (
                <label key={channel} className="check">
                  <TriStateCheckbox state={channelState(all, channel)} onChange={(on) => {
                      const changed = setChannel(all, channel, on);
                      if (changed.length) save.mutate(changed);
                    }} />
                  {t(channel === 'inApp' ? 'profile.inApp' : 'profile.email')}
                </label>
              ))}
            </div>
          </div>
          {groupPreferences(all).map((g) => (
            <section key={g.group} className="notify-prefs__group" aria-labelledby={`notify-group-${g.group}`}>
              <h3 className="notify-prefs__title" id={`notify-group-${g.group}`}>
                {t(g.title)}
              </h3>
              <ul className="notify-prefs">
                {g.prefs.map((p) => (
                  <li key={p.type} className="notify-prefs__row">
                    <div className="notify-prefs__text">
                      <strong>{t(`notify.${p.type}`)}</strong>
                      <span className="caption">{t(`notify.${p.type}.desc`)}</span>
                    </div>
                    <div className="notify-prefs__channels" role="group" aria-label={t(`notify.${p.type}`)}>
                      <label className="check">
                        <input type="checkbox" checked={p.inApp} onChange={(e) => save.mutate([{ ...p, inApp: e.target.checked }])} />
                        {t('profile.inApp')}
                      </label>
                      <label className="check">
                        <input type="checkbox" checked={p.email} onChange={(e) => save.mutate([{ ...p, email: e.target.checked }])} />
                        {t('profile.email')}
                      </label>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
    </Card>
  );
}
