import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { qk, useApi, useMe } from '../app/context';
import type { ThemePreference } from '../api/types';
import { Segmented, useToast } from '../components';
import { useT } from '../i18n';
import { applyTheme, readStoredTheme } from '../lib/theme';

/** Light, Dark or System (follow the device); applied at once and saved with the user. */
export function ThemeSwitch() {
  const me = useMe();
  const api = useApi();
  const t = useT();
  const toast = useToast();
  const client = useQueryClient();
  const [pref, setPref] = useState<ThemePreference>(me.theme ?? readStoredTheme());
  const save = useMutation({
    mutationFn: (theme: ThemePreference) => api.setTheme(theme),
    onSuccess: () => client.invalidateQueries({ queryKey: qk.me }),
    onError: (e) => toast.error(e),
  });
  return (
    <div className="theme-switch">
      <span className="theme-switch__label" id="theme-switch-label">
        {t('theme.label')}
      </span>
      <Segmented<ThemePreference>
        size="sm"
        mode="radio"
        ariaLabel={t('theme.label')}
        options={[
          { value: 'light', label: t('theme.light') },
          { value: 'dark', label: t('theme.dark') },
          { value: 'system', label: t('theme.system') },
        ]}
        value={pref}
        onChange={(v) => {
          setPref(v);
          applyTheme(v);
          save.mutate(v);
        }}
      />
    </div>
  );
}
