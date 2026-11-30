import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApprovalRules, BoardRole, FlowSettings, NcrBoard, SwitchingSettings } from '../../api/types';
import { useApi, useLookups, useSites } from '../../app/context';
import { Button, Card, CardTitle, ErrorState, Field, NumberValueInput, Segmented, Select, SkeletonRows, useToast } from '../../components';
import { useText } from '../../i18n';
import { fieldErrors } from '../../lib/errors';
import { BOARD_ROLES } from '../flow/labels';

const KEY = ['admin', 'flow'] as const;

/** Load the flow settings once for the three sections below. */
function useFlowSettings() {
  const api = useApi();
  return useQuery({ queryKey: KEY, queryFn: () => api.getFlowSettings() });
}

function useSave<T>(save: (input: T) => Promise<FlowSettings>, done: string) {
  const client = useQueryClient();
  const toast = useToast();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const mutation = useMutation({
    mutationFn: save,
    onSuccess: (next) => {
      setErrors({});
      client.setQueryData(KEY, next);
      toast.show(done);
    },
    onError: (e) => {
      const f = fieldErrors(e);
      setErrors(f);
      if (Object.keys(f).length === 0) toast.error(e);
    },
  });
  return { mutation, errors };
}

function Check({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flow-check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {label}
        {hint ? <span className="caption"> · {hint}</span> : null}
      </span>
    </label>
  );
}

/** Several people: the chosen ones as removable chips, and a list to add one more. */
function PeoplePicker({ label, options, value, onChange }: { label: string; options: { value: string; label: string }[]; value: string[]; onChange: (ids: string[]) => void }) {
  const chosen = value.map((id) => options.find((o) => o.value === id) ?? { value: id, label: id });
  return (
    <div className="flow-people">
      {chosen.length > 0 ? (
        <ul className="flow-people__chosen" aria-label={label}>
          {chosen.map((o) => (
            <li key={o.value}>
              <span>{o.label}</span>
              <button type="button" className="flow-people__remove" aria-label={`Remove ${o.label}`} onClick={() => onChange(value.filter((x) => x !== o.value))}>
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="caption">Nobody yet.</p>
      )}
      <Select aria-label={`Add to ${label}`} placeholder="Add a person…" value="" options={options.filter((o) => !value.includes(o.value))} onChange={(e) => e.target.value && onChange([...value, e.target.value])} />
    </div>
  );
}

function Loading({ query }: { query: ReturnType<typeof useFlowSettings> }) {
  return query.isError ? <ErrorState onRetry={() => void query.refetch()} /> : <SkeletonRows rows={4} label="Loading" />;
}

// ----- Approvals (P22) -----

/** Admin: when an inspection or a concession needs a second approver, and who may give it. */
export function ApprovalsSection() {
  const query = useFlowSettings();
  return (
    <Card pad>
      <CardTitle>Approval rules</CardTitle>
      <p className="muted settings-intro">
        A second approval is asked for when one of the rules below applies. The second approver must be another person than the first approver; administrators can always give it. The
        inspection shows &quot;Waiting for second approval&quot; until then, and both approvals are in its history and in the PDF report.
      </p>
      {query.data ? <ApprovalsForm initial={query.data.approvals} /> : <Loading query={query} />}
    </Card>
  );
}

function ApprovalsForm({ initial }: { initial: ApprovalRules }) {
  const api = useApi();
  const { users } = useLookups();
  const [rules, setRules] = useState<ApprovalRules>({ ...initial });
  const { mutation, errors } = useSave((x: ApprovalRules) => api.saveApprovalRules(x), 'Approval rules saved.');
  const set = (patch: Partial<ApprovalRules>) => setRules((r) => ({ ...r, ...patch }));
  const internal = users.filter((u) => !u.roles.includes('Supplier')).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <form
      className="capa-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        mutation.mutate(rules);
      }}
    >
      <fieldset className="settings-fieldset">
        <legend className="field__label">Ask for a second approval when</legend>
        <Check label="The approver changes the result to a better one" hint="for example Fail to Pass" checked={rules.overrideToBetter} onChange={(v) => set({ overrideToBetter: v })} />
        <Check label="The inspection has a critical defect" checked={rules.criticalDefect} onChange={(v) => set({ criticalDefect: v })} />
        <Check label="A defect is accepted as is (use as is)" checked={rules.useAsIs} onChange={(v) => set({ useAsIs: v })} />
        <Check label="A concession is approved" checked={rules.concession} onChange={(v) => set({ concession: v })} />
      </fieldset>
      <div className="field">
        <span className="field__label">Second approvers</span>
        <Segmented<ApprovalRules['approverMode']>
          mode="radio"
          ariaLabel="Second approvers"
          options={[
            { value: 'Role', label: 'By role' },
            { value: 'Users', label: 'Named people' },
          ]}
          value={rules.approverMode}
          onChange={(v) => set({ approverMode: v })}
        />
      </div>
      {rules.approverMode === 'Role' ? (
        <Field label="Role" hint="QC managers of the site, or management and administrators of every site." error={errors.approverRole}>
          {(p) => (
            <Select
              {...p}
              value={rules.approverRole}
              onChange={(e) => set({ approverRole: e.target.value as ApprovalRules['approverRole'] })}
              options={[
                { value: 'QcManager', label: 'QC manager (of the site)' },
                { value: 'Management', label: 'Management' },
                { value: 'Admin', label: 'Administrator' },
              ]}
            />
          )}
        </Field>
      ) : (
        <div className="field">
          <span className="field__label">People</span>
          <PeoplePicker label="Second approvers" options={internal.map((u) => ({ value: u.id, label: u.name }))} value={rules.approverUserIds} onChange={(ids) => set({ approverUserIds: ids })} />
          {errors.approverUserIds ? <p className="field__error">{errors.approverUserIds}</p> : null}
        </div>
      )}
      <div>
        <Button type="submit" icon="check" loading={mutation.isPending}>
          Save
        </Button>
      </div>
    </form>
  );
}

// ----- Switching (P06) -----

/** Admin: ISO 2859-1 switching per inspection type, reduced inspection and the gap that resets it. */
export function SwitchingSection() {
  const query = useFlowSettings();
  return (
    <Card pad>
      <CardTitle>Sampling switching</CardTitle>
      <p className="muted settings-intro">
        With switching on, AQL sampling follows ISO 2859-1 per supplier, product type and inspection type: normal inspection moves to tightened when 2 of 5 consecutive lots are not accepted,
        back to normal after 5 accepted lots in a row, and inspection is discontinued (a warning) after 5 lots not accepted on tightened. Reduced inspection is used only where it is allowed
        below, after a switching score of 30 and with no gap in production longer than the limit. The state is copied onto each inspection when it starts.
      </p>
      {query.data ? <SwitchingForm initial={query.data.switching} /> : <Loading query={query} />}
    </Card>
  );
}

function SwitchingForm({ initial }: { initial: SwitchingSettings }) {
  const api = useApi();
  const text = useText();
  const { inspectionTypes } = useLookups();
  const [s, setS] = useState<SwitchingSettings>({ ...initial });
  const { mutation, errors } = useSave((x: SwitchingSettings) => api.saveSwitchingSettings(x), 'Switching settings saved.');
  const toggle = (list: string[], id: string, on: boolean) => (on ? [...new Set([...list, id])] : list.filter((x) => x !== id));
  return (
    <form
      className="capa-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        mutation.mutate(s);
      }}
    >
      <fieldset className="settings-fieldset">
        <legend className="field__label">Switching on for</legend>
        {inspectionTypes.map((x) => (
          <Check key={x.id} label={text(x.name)} checked={s.enabledTypeIds.includes(x.id)} onChange={(v) => setS({ ...s, enabledTypeIds: toggle(s.enabledTypeIds, x.id, v), reducedTypeIds: v ? s.reducedTypeIds : s.reducedTypeIds.filter((y) => y !== x.id) })} />
        ))}
      </fieldset>
      <fieldset className="settings-fieldset">
        <legend className="field__label">Reduced inspection allowed for</legend>
        {inspectionTypes
          .filter((x) => s.enabledTypeIds.includes(x.id))
          .map((x) => (
            <Check key={x.id} label={text(x.name)} checked={s.reducedTypeIds.includes(x.id)} onChange={(v) => setS({ ...s, reducedTypeIds: toggle(s.reducedTypeIds, x.id, v) })} />
          ))}
      </fieldset>
      <Field label="Longest gap in production (days)" hint="A longer gap between lots ends reduced inspection and blocks the switch to it." error={errors.maxGapDays}>
        {(p) => <NumberValueInput {...p} decimals={0} value={s.maxGapDays} onNumberChange={(v) => setS({ ...s, maxGapDays: v ?? 0 })} />}
      </Field>
      <div>
        <Button type="submit" icon="check" loading={mutation.isPending}>
          Save
        </Button>
      </div>
    </form>
  );
}

// ----- NCR board (P14) -----

/** Admin: who reviews NCRs at each site (quality, production, purchasing). */
export function NcrBoardSection() {
  const query = useFlowSettings();
  const sites = useSites();
  const [siteId, setSiteId] = useState(sites[0]?.id ?? '');
  const board = query.data?.boards.find((b) => b.siteId === siteId) ?? { siteId, members: [] };
  return (
    <Card pad>
      <CardTitle>NCR review board</CardTitle>
      <p className="muted settings-intro">
        When an NCR goes to review, each member of its site&apos;s board is asked for a recommendation. Without a board, the site&apos;s QC managers review. The decision is taken by a QC manager
        of the site.
      </p>
      {sites.length > 1 ? (
        <Field label="Site">{(p) => <Select {...p} value={siteId} onChange={(e) => setSiteId(e.target.value)} options={sites.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))} />}</Field>
      ) : null}
      {query.data ? <BoardForm key={siteId} initial={board} /> : <Loading query={query} />}
    </Card>
  );
}

function BoardForm({ initial }: { initial: NcrBoard }) {
  const api = useApi();
  const { users } = useLookups();
  const [members, setMembers] = useState(initial.members);
  const { mutation, errors } = useSave((x: NcrBoard) => api.saveNcrBoard(x), 'NCR board saved.');
  const candidates = users.filter((u) => !u.roles.includes('Supplier') && (u.siteIds.length === 0 || u.siteIds.includes(initial.siteId))).sort((a, b) => a.name.localeCompare(b.name));
  const of = (role: BoardRole) => members.filter((m) => m.role === role).map((m) => m.userId);
  const setRole = (role: BoardRole, ids: string[]) => setMembers([...members.filter((m) => m.role !== role), ...ids.map((userId) => ({ role, userId }))]);
  return (
    <form
      className="capa-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        mutation.mutate({ siteId: initial.siteId, members });
      }}
    >
      {BOARD_ROLES.map((role) => (
        <div className="field" key={role}>
          <span className="field__label">{role}</span>
          <PeoplePicker label={role} options={candidates.map((u) => ({ value: u.id, label: u.name }))} value={of(role)} onChange={(ids) => setRole(role, ids)} />
        </div>
      ))}
      {errors.members ? <p className="field__error">{errors.members}</p> : null}
      <div>
        <Button type="submit" icon="check" loading={mutation.isPending}>
          Save
        </Button>
      </div>
    </form>
  );
}
