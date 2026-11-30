// Round 3, batch A: role descriptions on Settings › Users, in the user's language (EN/DA/PL/IT).
import type { Role } from '../../api/types';
import { Card, CardTitle } from '../../components';
import { useT, type MessageKey } from '../../i18n';
import { GUIDE_ROLES, roleGuide } from './roleGuide';

/** Next to a role checkbox: one line on the role and what it can do. */
export function RoleHint({ role, id }: { role: Role; id?: string }) {
  const t = useT();
  const g = roleGuide(role);
  return (
    <span className="role-hint" id={id}>
      <span>{t(g.summary)}</span>
      <span className="caption">
        {t('roleGuide.can')}: {g.can.map((k) => t(k)).join(' · ')}
      </span>
    </span>
  );
}

/** A compact overview of every role: what it sees and what it can do. */
export function RoleOverview() {
  const t = useT();
  return (
    <Card pad aria-labelledby="role-guide-title">
      <CardTitle id="role-guide-title">{t('roleGuide.title')}</CardTitle>
      <p className="muted settings-intro">{t('roleGuide.intro')}</p>
      <ul className="role-guide">
        {GUIDE_ROLES.map((role) => {
          const g = roleGuide(role);
          return (
            <li key={role} className="role-guide__role" aria-labelledby={`role-guide-${role}`}>
              <strong className="role-guide__name" id={`role-guide-${role}`}>
                {t(`role.${role}` as MessageKey)}
              </strong>
              <span className="role-guide__summary">{t(g.summary)}</span>
              <dl className="role-guide__facts">
                <dt>{t('roleGuide.sees')}</dt>
                <dd>{t(g.sees)}</dd>
                <dt>{t('roleGuide.can')}</dt>
                <dd>
                  <ul>
                    {g.can.map((k) => (
                      <li key={k}>{t(k)}</li>
                    ))}
                  </ul>
                </dd>
              </dl>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
