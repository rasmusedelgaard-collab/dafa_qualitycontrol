import { useMutation, useQueryClient } from '@tanstack/react-query';
import { qk, useApi, useMe } from '../app/context';
import { LANGUAGES, type LanguageCode } from '../api/types';
import { Card, CardTitle, Field, Pill, Select, useToast } from '../components';
import { translate, useT } from '../i18n';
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
      await client.invalidateQueries({ queryKey: qk.me });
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
    </div>
  );
}
