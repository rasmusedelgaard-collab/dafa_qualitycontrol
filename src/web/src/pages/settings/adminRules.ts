// Rules and links shared by the admin screens (kept apart from the components for fast refresh).
import type { AdminUser, AuditEvent, Id } from '../../api/types';

/** Where an audit event's entity lives in the app (null: no screen of its own). */
export function auditEntityLink(e: Pick<AuditEvent, 'entityType' | 'entityId' | 'entityExists'>): string | null {
  if (!e.entityExists || !e.entityId) return null;
  switch (e.entityType) {
    case 'Inspection':
      return `/inspections/${e.entityId}`;
    case 'Capa':
      return `/capa/${e.entityId}`;
    case 'Template':
      return `/templates/${e.entityId}`;
    case 'Complaint':
      return `/complaints/${e.entityId}`;
    case 'SupplierInspection':
      return `/self-inspections/${e.entityId}`;
    case 'User':
      return '/settings/users';
    case 'Site':
      return '/settings/sites';
    case 'Supplier':
      return '/settings/suppliers';
    case 'InspectionType':
      return '/settings/inspection-types';
    case 'ProductType':
      return '/settings/product-types';
    case 'DefectType':
    case 'DefectCategory':
      return '/settings/defects';
    default:
      return null;
  }
}

/** Why a user's admin role or account cannot be taken away now (the API's rules), or null. */
export function adminLock(user: AdminUser, all: AdminUser[], meId: Id): { note: string; role: string } | null {
  if (user.isExternal || !user.roles.includes('Admin')) return null;
  if (user.id === meId) return { note: 'This is you. You cannot remove your own administrator role or deactivate yourself. Ask another administrator.', role: 'You cannot remove your own administrator role.' };
  const others = all.filter((u) => u.id !== user.id && u.isActive && !u.isExternal && u.roles.includes('Admin'));
  if (user.isActive && others.length === 0) return { note: 'This is the only active administrator. Make someone else an administrator first.', role: 'The only active administrator keeps this role.' };
  return null;
}

