// Admin: Settings › Users (T19). Internal users (roles and sites) and supplier users (invitations).
// English only, like the other admin screens. The API enforces every rule shown here.
import { useDeferredValue, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AdminUser, Id, LanguageCode, Role } from '../../api/types';
import { LANGUAGES } from '../../api/types';
import { qk, useApi, useLookups, useMe } from '../../app/context';
import { Button, Card, CardTitle, EmptyState, ErrorState, Field, Modal, Pill, Segmented, Select, SkeletonRows, PagedTable, TextInput, useToast, type Column } from '../../components';
import { formatDate, formatDateTime } from '../../lib/dates';
import { errorMessage, fieldErrors } from '../../lib/errors';
import { adminLock } from './adminRules';

type Filter = 'internal' | 'suppliers' | 'inactive';

const INTERNAL_ROLES: { role: Role; label: string; help: string }[] = [
  { role: 'Inspector', label: 'Inspector', help: 'Runs inspections at their sites.' },
  { role: 'ProductionUser', label: 'Production', help: 'In-line checks at their sites.' },
  { role: 'QcManager', label: 'QC manager', help: 'Approves inspections, raises and verifies CAPAs at their sites.' },
  { role: 'Management', label: 'Management', help: 'Reads everything at all sites, including dashboards.' },
  { role: 'Admin', label: 'Administrator', help: 'All sites, settings and users.' },
];
const ROLE_LABEL: Record<Role, string> = { Inspector: 'Inspector', ProductionUser: 'Production', QcManager: 'QC manager', Admin: 'Administrator', Management: 'Management', Supplier: 'Supplier' };
const LANGUAGE_LABEL: Record<LanguageCode, string> = { en: 'English', da: 'Danish', pl: 'Polish', it: 'Italian' };

const INVITATION: Record<AdminUser['invitation'], { label: string; tone: 'green' | 'amber' | 'red' | 'gray' }> = {
  None: { label: 'Not invited', tone: 'gray' },
  Pending: { label: 'Invitation sent', tone: 'amber' },
  Expired: { label: 'Invitation expired', tone: 'red' },
  Accepted: { label: 'Signed up', tone: 'green' },
};

/** Settings › Users. */
export function UsersSection() {
  const api = useApi();
  const { sites } = useLookups();
  const [filter, setFilter] = useState<Filter>('internal');
  const [q, setQ] = useState('');
  const search = useDeferredValue(q.trim().toLowerCase());
  const [editing, setEditing] = useState<AdminUser | 'new-internal' | 'new-supplier' | null>(null);
  const users = useQuery({ queryKey: qk.admin('users'), queryFn: () => api.getUsers() });

  const siteCodes = (ids: Id[]) => sites.filter((s) => ids.includes(s.id)).map((s) => s.code).join(', ');
  const rows = (users.data ?? [])
    .filter((u) => (filter === 'inactive' ? !u.isActive : u.isActive && (filter === 'suppliers' ? u.isExternal : !u.isExternal)))
    .filter((u) => !search || [u.name, u.email, u.supplierName ?? ''].some((x) => x.toLowerCase().includes(search)));
  const counts = {
    internal: (users.data ?? []).filter((u) => u.isActive && !u.isExternal).length,
    suppliers: (users.data ?? []).filter((u) => u.isActive && u.isExternal).length,
    inactive: (users.data ?? []).filter((u) => !u.isActive).length,
  };

  const columns: Column<AdminUser>[] = [
    {
      key: 'name',
      header: 'Name',
      className: 'cell-wide',
      render: (u) => (
        <span className="stack" style={{ gap: 2 }}>
          <strong>{u.name}</strong>
          <span className="caption">{u.email || '–'}</span>
        </span>
      ),
    },
    filter === 'suppliers' || (filter === 'inactive' && rows.some((u) => u.isExternal))
      ? { key: 'supplier', header: 'Supplier', render: (u) => u.supplierName ?? '–' }
      : { key: 'sites', header: 'Sites', render: (u) => (u.isExternal ? '–' : u.roles.includes('Admin') || u.roles.includes('Management') ? 'All sites' : siteCodes(u.siteIds) || 'None') },
    { key: 'roles', header: 'Roles', render: (u) => u.roles.map((r) => ROLE_LABEL[r]).join(', ') || 'No role' },
    {
      key: 'status',
      header: 'Status',
      render: (u) =>
        u.anonymised ? (
          <Pill tone="gray">Anonymised</Pill>
        ) : !u.isActive ? (
          <Pill tone="gray">Inactive</Pill>
        ) : u.isExternal ? (
          <Pill tone={INVITATION[u.invitation].tone}>{INVITATION[u.invitation].label}</Pill>
        ) : u.rolesFromDirectory ? (
          <Pill tone="blue">From Entra groups</Pill>
        ) : (
          <Pill tone="green">Active</Pill>
        ),
    },
    { key: 'last', header: 'Last sign-in', className: 'nowrap', render: (u) => (u.lastSignInAt ? formatDate(u.lastSignInAt) : 'Never') },
  ];

  return (
    <>
      <Card pad>
        <CardTitle
          action={
            <span className="row-flex" style={{ gap: 8 }}>
              <Button variant="secondary" size="md" icon="plus" onClick={() => setEditing('new-internal')}>
                Add DAFA user
              </Button>
              <Button variant="secondary" size="md" icon="send" onClick={() => setEditing('new-supplier')}>
                Invite supplier user
              </Button>
            </span>
          }
        >
          Users
        </CardTitle>
        <p className="muted settings-intro">
          DAFA employees sign in with their DAFA account; their roles and sites are set here, or from Entra groups when the group mapping is configured. Supplier users see only their own supplier&apos;s shared inspections, defects and escalated CAPAs. They get an e-mail invitation and set their password with Microsoft. Every change is recorded in the audit log.
        </p>
        <div className="toolbar">
          <Segmented<Filter>
            ariaLabel="Which users"
            options={[
              { value: 'internal', label: `DAFA (${counts.internal})` },
              { value: 'suppliers', label: `Suppliers (${counts.suppliers})` },
              { value: 'inactive', label: `Inactive (${counts.inactive})` },
            ]}
            value={filter}
            onChange={setFilter}
          />
          <TextInput type="search" className="toolbar__search" aria-label="Search users" placeholder="Search name, e-mail or supplier" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {users.isLoading ? (
          <SkeletonRows rows={5} label="Loading users" />
        ) : users.isError ? (
          <ErrorState onRetry={() => void users.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState compact title="No users match" />
        ) : (
          <PagedTable tableId="admin-users" resetKey={`${filter}|${search}`} caption="Users" columns={columns} rows={rows} rowKey={(u) => u.id} onRowClick={setEditing} />
        )}
      </Card>
      {editing === 'new-internal' ? <NewInternalDialog onClose={() => setEditing(null)} /> : null}
      {editing === 'new-supplier' ? <InviteDialog onClose={() => setEditing(null)} /> : null}
      {editing && typeof editing === 'object' ? <UserDialog user={editing} all={users.data ?? []} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

/** Saves through the API, refreshes the list (and the audit log), and keeps field errors for the form. */
function useUserSave<T>(save: (value: T) => Promise<AdminUser>, message: (u: AdminUser) => string, onDone: (u: AdminUser) => void) {
  const client = useQueryClient();
  const toast = useToast();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const mutation = useMutation({
    mutationFn: save,
    onSuccess: (u) => {
      setErrors({});
      void client.invalidateQueries({ queryKey: qk.admin('users') });
      void client.invalidateQueries({ queryKey: qk.admin('audit') });
      void client.invalidateQueries({ queryKey: qk.admin('outbox') });
      void client.invalidateQueries({ queryKey: qk.lookups });
      toast.show(message(u));
      onDone(u);
    },
    onError: (e) => {
      const fields = fieldErrors(e);
      setErrors(fields);
      if (Object.keys(fields).length === 0) toast.show(errorMessage(e));
    },
  });
  return { mutation, errors };
}

/**
 * Role checkboxes. `locked` keeps a role ticked and says why (yourself, the last administrator),
 * so the rule is clear before saving; the API enforces it as well.
 */
function RolesField({ roles, onChange, disabled, error, locked = {} }: { roles: Role[]; onChange: (r: Role[]) => void; disabled?: boolean; error?: string; locked?: Partial<Record<Role, string>> }) {
  return (
    <fieldset className="field user-checks" disabled={disabled}>
      <legend className="field__label">Roles</legend>
      {INTERNAL_ROLES.map((r) => {
        const reason = roles.includes(r.role) ? locked[r.role] : undefined;
        const hintId = `role-lock-${r.role}`;
        return (
          <label key={r.role} className="check user-checks__row">
            <input
              type="checkbox"
              checked={roles.includes(r.role)}
              disabled={!!reason}
              aria-describedby={reason ? hintId : undefined}
              onChange={(e) => onChange(e.target.checked ? [...roles, r.role] : roles.filter((x) => x !== r.role))}
            />
            <span className="stack" style={{ gap: 0 }}>
              <span>{r.label}</span>
              <span className="caption">{r.help}</span>
              {reason ? (
                <span className="user-lock" id={hintId}>
                  {reason}
                </span>
              ) : null}
            </span>
          </label>
        );
      })}
      {error ? (
        <span className="field__error" role="alert">
          {error}
        </span>
      ) : null}
    </fieldset>
  );
}

function SitesField({ siteIds, onChange, disabled, allSites, error }: { siteIds: Id[]; onChange: (s: Id[]) => void; disabled?: boolean; allSites: boolean; error?: string }) {
  const { sites } = useLookups();
  return (
    <fieldset className="field user-checks" disabled={disabled}>
      <legend className="field__label">Sites</legend>
      {allSites ? <span className="field__hint">Administrators and management see all sites; the sites below matter only for notifications to QC managers.</span> : null}
      <div className="user-checks__sites">
        {sites.map((s) => (
          <label key={s.id} className="check">
            <input type="checkbox" checked={siteIds.includes(s.id)} onChange={(e) => onChange(e.target.checked ? [...siteIds, s.id] : siteIds.filter((x) => x !== s.id))} />
            {s.code} · {s.name}
          </label>
        ))}
      </div>
      {error ? (
        <span className="field__error" role="alert">
          {error}
        </span>
      ) : null}
    </fieldset>
  );
}

const languageOptions = LANGUAGES.map((l) => ({ value: l.code, label: l.label }));

function NewInternalDialog({ onClose }: { onClose: () => void }) {
  const api = useApi();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [language, setLanguage] = useState<LanguageCode>('en');
  const [roles, setRoles] = useState<Role[]>(['Inspector']);
  const [siteIds, setSiteIds] = useState<Id[]>([]);
  const { mutation, errors } = useUserSave(() => api.createInternalUser({ name, email, jobTitle: jobTitle || null, roles, siteIds, language }), (u) => `${u.name} added.`, onClose);
  return (
    <Modal
      title="Add DAFA user"
      subtitle="They sign in with their DAFA account (Microsoft Entra ID); the account is linked by e-mail at the first sign-in."
      onClose={onClose}
      onSubmit={() => mutation.mutate(undefined)}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={mutation.isPending}>
            Add user
          </Button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="Name" error={errors.name}>
          {(p) => <TextInput {...p} value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field label="E-mail (DAFA account)" error={errors.email}>
          {(p) => <TextInput {...p} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />}
        </Field>
        <Field label="Job title" optional error={errors.jobTitle}>
          {(p) => <TextInput {...p} value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} />}
        </Field>
        <Field label="Language" error={errors.language}>
          {(p) => <Select {...p} options={languageOptions} value={language} onChange={(e) => setLanguage(e.target.value as LanguageCode)} />}
        </Field>
      </div>
      <RolesField roles={roles} onChange={setRoles} error={errors.roles} />
      <SitesField siteIds={siteIds} onChange={setSiteIds} allSites={roles.includes('Admin') || roles.includes('Management')} error={errors.siteIds} />
    </Modal>
  );
}

function InviteDialog({ onClose }: { onClose: () => void }) {
  const api = useApi();
  const { suppliers } = useLookups();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [supplierId, setSupplierId] = useState<Id>('');
  const [language, setLanguage] = useState<LanguageCode>('en');
  const { mutation, errors } = useUserSave(
    () => api.inviteSupplierUser({ name, email, supplierId: supplierId || null, language }),
    (u) => `Invitation sent to ${u.email}.`,
    onClose,
  );
  return (
    <Modal
      title="Invite supplier user"
      subtitle="They get an e-mail in their language with a link that works once and expires after 7 days. They create their password with Microsoft (External ID)."
      onClose={onClose}
      onSubmit={() => mutation.mutate(undefined)}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" icon="send" loading={mutation.isPending}>
            Send invitation
          </Button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="Supplier" error={errors.supplierId}>
          {(p) => <Select {...p} placeholder="Choose the supplier" options={suppliers.filter((s) => s.isActive).map((s) => ({ value: s.id, label: `${s.number} ${s.name}` }))} value={supplierId} onChange={(e) => setSupplierId(e.target.value)} />}
        </Field>
        <Field label="Language" hint="For the e-mails and the app." error={errors.language}>
          {(p) => <Select {...p} options={languageOptions} value={language} onChange={(e) => setLanguage(e.target.value as LanguageCode)} />}
        </Field>
        <Field label="Name" error={errors.name}>
          {(p) => <TextInput {...p} value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field label="E-mail" hint="They sign in with this address." error={errors.email}>
          {(p) => <TextInput {...p} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />}
        </Field>
      </div>
    </Modal>
  );
}

function UserDialog({ user, all, onClose }: { user: AdminUser; all: AdminUser[]; onClose: () => void }) {
  const api = useApi();
  const me = useMe();
  const { suppliers } = useLookups();
  const [name, setName] = useState(user.name);
  const [jobTitle, setJobTitle] = useState(user.jobTitle ?? '');
  const [language, setLanguage] = useState<LanguageCode>(user.language);
  const [roles, setRoles] = useState<Role[]>(user.roles);
  const [siteIds, setSiteIds] = useState<Id[]>(user.siteIds);
  const [supplierId, setSupplierId] = useState<Id>(user.supplierId ?? '');
  const self = user.id === me.id;
  const directory = user.rolesFromDirectory;
  const lock = adminLock(user, all, me.id);
  const anonymised = user.anonymised;
  const [confirmAnonymise, setConfirmAnonymise] = useState(false);
  const { mutation: save, errors } = useUserSave(
    () =>
      api.updateUser(
        user.id,
        user.isExternal
          ? { name, jobTitle, language, supplierId: supplierId || null }
          : { name, jobTitle, language, ...(directory ? {} : { roles, siteIds }) },
      ),
    (u) => `${u.name} saved.`,
    onClose,
  );
  const { mutation: active } = useUserSave((value: boolean) => api.setUserActive(user.id, value), (u) => (u.isActive ? `${u.name} reactivated.` : `${u.name} deactivated.`), onClose);
  const { mutation: invite } = useUserSave(() => api.resendInvitation(user.id), (u) => `New invitation sent to ${u.email}.`, onClose);
  const { mutation: anonymise } = useUserSave(() => api.anonymiseUser(user.id), (u) => `Anonymised as ${u.name}.`, onClose);

  return (
    <Modal
      title={user.name}
      subtitle={[user.email, user.isExternal ? user.supplierName : null, user.lastSignInAt ? `last sign-in ${formatDateTime(user.lastSignInAt)}` : 'never signed in'].filter(Boolean).join(' · ')}
      onClose={onClose}
      onSubmit={() => save.mutate(undefined)}
      wide
      footer={
        anonymised ? (
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        ) : (
        <>
          {user.isActive ? (
            <Button variant="danger" icon="trash" disabled={self || !!lock} aria-describedby={lock ? 'user-lock-note' : undefined} loading={active.isPending} onClick={() => active.mutate(false)}>
              Deactivate
            </Button>
          ) : (
            <>
              <Button variant="danger" onClick={() => setConfirmAnonymise(true)}>
                Anonymise
              </Button>
              <Button variant="secondary" loading={active.isPending} onClick={() => active.mutate(true)}>
                Reactivate
              </Button>
            </>
          )}
          {user.isExternal && user.isActive && user.invitation !== 'Accepted' ? (
            <Button variant="secondary" icon="send" loading={invite.isPending} onClick={() => invite.mutate(undefined)}>
              {user.invitation === 'None' ? 'Send invitation' : 'Send new invitation'}
            </Button>
          ) : null}
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={save.isPending}>
            Save
          </Button>
        </>
        )
      }
    >
      {anonymised ? (
        <p className="user-note">
          <Pill tone="gray">Anonymised</Pill> Name and e-mail were removed on {formatDate(user.anonymisedAt)} at an administrator&apos;s request. Their inspections, defects, CAPAs and the audit trail are kept under this name. This user cannot be changed or reactivated.
        </p>
      ) : lock ? (
        <p className="user-note" id="user-lock-note">
          {lock.note}
        </p>
      ) : self ? (
        <p className="caption">This is you. You cannot deactivate yourself or remove your own administrator role.</p>
      ) : null}
      {!anonymised && !user.isActive ? (
        <p className="caption">Inactive: they cannot sign in. Anonymise removes their name and e-mail for good (for example when they ask for it under GDPR); their records stay.</p>
      ) : null}
      {user.isExternal ? (
        <p className="caption">
          {INVITATION[user.invitation].label}
          {user.invitation === 'Pending' && user.invitationExpiresAt ? `, valid until ${formatDateTime(user.invitationExpiresAt)}` : ''}
          {user.invitation === 'Expired' ? '. Send a new invitation; the old link no longer works.' : '.'}
        </p>
      ) : null}
      <fieldset className="fieldset" disabled={anonymised}>
      <div className="form-grid">
        <Field label="Name" error={errors.name}>
          {(p) => <TextInput {...p} value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field label="Job title" optional error={errors.jobTitle}>
          {(p) => <TextInput {...p} value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} />}
        </Field>
        <Field label="Language" error={errors.language}>
          {(p) => <Select {...p} options={languageOptions} value={language} onChange={(e) => setLanguage(e.target.value as LanguageCode)} />}
        </Field>
        {user.isExternal ? (
          <Field label="Supplier" error={errors.supplierId}>
            {(p) => <Select {...p} options={suppliers.map((s) => ({ value: s.id, label: `${s.number} ${s.name}` }))} value={supplierId} onChange={(e) => setSupplierId(e.target.value)} />}
          </Field>
        ) : null}
      </div>
      {user.isExternal ? (
        <p className="caption">Supplier users have the Supplier role only and no sites. Language: {LANGUAGE_LABEL[user.language]}.</p>
      ) : (
        <>
          {directory ? <p className="caption">Roles and sites come from this user&apos;s Entra groups and are set again at each sign-in. Change the group membership in Entra.</p> : null}
          <RolesField roles={roles} onChange={setRoles} disabled={directory} error={errors.roles} locked={lock && user.roles.includes('Admin') ? { Admin: lock.role } : {}} />
          <SitesField siteIds={siteIds} onChange={setSiteIds} disabled={directory} allSites={roles.includes('Admin') || roles.includes('Management')} error={errors.siteIds} />
        </>
      )}
      </fieldset>
      {confirmAnonymise ? (
        <Modal
          title={`Anonymise ${user.name}?`}
          subtitle="This cannot be undone."
          onClose={() => setConfirmAnonymise(false)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirmAnonymise(false)}>
                Cancel
              </Button>
              <Button variant="danger" loading={anonymise.isPending} onClick={() => anonymise.mutate(undefined)}>
                Anonymise
              </Button>
            </>
          }
        >
          <p>
            The name and e-mail address are replaced by “Former user” and a number in the user record, the audit log, notifications and e-mails, and on their signatures. Their notifications, e-mails and invitation links are deleted.
          </p>
          <p className="caption">Inspections, defects, CAPAs and the audit trail stay, so the history remains complete. The change is recorded in the audit log.</p>
        </Modal>
      ) : null}
    </Modal>
  );
}
