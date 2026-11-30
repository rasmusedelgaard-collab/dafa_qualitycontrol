import { useState } from 'react';
import { collectDiagnostics, type DiagnosticLine } from '../lib/diagnostics';
import { useApi } from './context';
import { useT } from '../i18n';

/**
 * A discreet link under every sign-in screen. Opens a short list of facts about this browser and
 * the site's answers (no secrets), so a tester whose sign-in fails can read us the result.
 */
export function SignInHelp() {
  const api = useApi();
  const t = useT();
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<DiagnosticLine[]>();
  const check = () => {
    setLines(undefined);
    collectDiagnostics(api, __BUILD_ID__).then(setLines, () => setLines([{ label: 'Check', value: 'could not run in this browser', ok: false }]));
  };
  return (
    <div className="signin-help">
      <button
        type="button"
        className="signin-help__toggle"
        aria-expanded={open}
        onClick={() => {
          if (!open) check();
          setOpen(!open);
        }}
      >
        {t('signin.helpToggle')}
      </button>
      {open ? (
        <div className="diag" role="region" aria-label={t('signin.helpRegion')}>
          <p className="secondary">{t('signin.helpText')}</p>
          {lines ? (
            <dl className="diag__list">
              {lines.map((line) => (
                <div key={line.label} className={`diag__row${line.ok === false ? ' diag__row--bad' : ''}`}>
                  <dt>{line.label}</dt>
                  <dd>{line.value}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="secondary" role="status">
              {t('signin.helpChecking')}
            </p>
          )}
          <button type="button" className="signin-help__toggle" onClick={check}>
            {t('signin.helpAgain')}
          </button>
        </div>
      ) : null}
    </div>
  );
}
