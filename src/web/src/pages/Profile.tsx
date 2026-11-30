import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { qk, useApi, useMe } from '../app/context';
import { LANGUAGES, type LanguageCode, type NotificationPreference } from '../api/types';
import { Card, CardTitle, ErrorState, Field, Pill, Select, SkeletonRows, useToast } from '../components';
import { loadLanguage, translate, useT } from '../i18n';
import { ThemeSwitch } from '../shell/ThemeSwitch';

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

/** Release 4 (B11): in the app and/or by e-mail, per notification type that concerns the user. */
function NotificationSettings() {
  const me = useMe();
  const api = useApi();
  const t = useT();
  const toast = useToast();
  const client = useQueryClient();
  const key = ['me', 'notification-preferences'] as const;
  const prefs = useQuery({ queryKey: key, queryFn: () => api.getNotificationPreferences() });
  const save = useMutation({
    mutationFn: (p: NotificationPreference) => api.saveNotificationPreferences([p]),
    onMutate: (p) => {
      // Shown at once; the server's answer replaces it.
      client.setQueryData<NotificationPreference[]>(key, (old) => old?.map((x) => (x.type === p.type ? p : x)));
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
        <ul className="notify-prefs">
          {prefs.data?.map((p) => (
            <li key={p.type} className="notify-prefs__row">
              <div className="notify-prefs__text">
                <strong>{t(`notify.${p.type}`)}</strong>
                <span className="caption">{t(`notify.${p.type}.desc`)}</span>
              </div>
              <div className="notify-prefs__channels" role="group" aria-label={t(`notify.${p.type}`)}>
                <label className="check">
                  <input type="checkbox" checked={p.inApp} onChange={(e) => save.mutate({ ...p, inApp: e.target.checked })} />
                  {t('profile.inApp')}
                </label>
                <label className="check">
                  <input type="checkbox" checked={p.email} onChange={(e) => save.mutate({ ...p, email: e.target.checked })} />
                  {t('profile.email')}
                </label>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
