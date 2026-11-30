// Round 3, batch A: what each role can see and do, for Settings › Users. Derived from the same rules
// the app uses (`permissions` in app/context.tsx, which mirrors the API's AccessProfile and service
// guards), so the description cannot drift from what a role really allows.
import type { Role } from '../../api/types';
import { permissions } from '../../app/context';
import type { MessageKey } from '../../i18n';

/** Every role, internal ones first in the order of the role checkboxes. */
export const GUIDE_ROLES: Role[] = ['Inspector', 'ProductionUser', 'QcManager', 'Management', 'Admin', 'Supplier'];

export interface RoleGuideEntry {
  role: Role;
  summary: MessageKey;
  /** What the role sees: own sites, all sites (AccessProfile.SeesAllSites), or what is shared with the supplier. */
  sees: MessageKey;
  /** What the role can do, one phrase per permission. */
  can: MessageKey[];
}

export function roleGuide(role: Role): RoleGuideEntry {
  const external = role === 'Supplier';
  const p = permissions({ isExternal: external, roles: [role] });
  // Same rule as AccessProfile.SeesAllSites on the server.
  const allSites = !external && (role === 'Admin' || role === 'Management');
  const can: MessageKey[] = [];
  if (p.isSupplier) can.push('roleGuide.can.supplier');
  if (p.canInspect) can.push('roleGuide.can.inspect');
  if (p.canRaiseNcr) can.push('roleGuide.can.raiseNcr');
  if (p.canLogComplaint) can.push('roleGuide.can.logComplaint');
  if (p.canApprove) can.push('roleGuide.can.approve');
  if (p.canRaiseCapa) can.push('roleGuide.can.capa');
  if (p.canAssignSelfInspection) can.push('roleGuide.can.selfInspection');
  if (p.canSeeDashboards) can.push('roleGuide.can.dashboards');
  if (p.canManageDocuments) can.push('roleGuide.can.manageDocuments');
  else if (p.canSeeDocuments) can.push('roleGuide.can.readDocuments');
  if (p.canManageTemplates) can.push('roleGuide.can.templates');
  if (p.canSeeSettings) can.push('roleGuide.can.settings');
  // A role that may change nothing says so.
  const changes = p.isSupplier || p.canInspect || p.canRaiseNcr || p.canLogComplaint || p.canApprove || p.canRaiseCapa || p.canAssignSelfInspection || p.canManageDocuments || p.canManageTemplates || p.canSeeSettings;
  if (!changes) can.push('roleGuide.can.readOnly');
  return {
    role,
    summary: `roleGuide.summary.${role}` as MessageKey,
    sees: external ? 'roleGuide.scope.supplier' : allSites ? 'roleGuide.scope.all' : 'roleGuide.scope.own',
    can,
  };
}
