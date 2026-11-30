// Release 4 (P10): conditional logic in the checklist editor, without code. Admin screen (English).
import { Button, Field, Select, TextInput } from '../../components';
import { RULE_ROLES, type ItemRule, type RuleCondition, type TemplateItem, type TemplateSection } from '../../api/types';
import { useLookups } from '../../app/context';
import { conditionsFor, newRule } from '../../lib/checklist';


const CONDITION_LABEL: Record<RuleCondition, string> = {
  Fail: 'the item fails',
  Pass: 'the item passes',
  NotApplicable: 'the item is N/A',
  Choice: 'one of these answers is chosen',
  Below: 'the value is below',
  Above: 'the value is above',
  Outside: 'the value is outside',
};

const ROLE_LABEL: Record<string, string> = { QcManager: 'QC managers of the site', Inspector: 'Inspectors of the site', Management: 'Management' };

const num = (v: string): number | null => (v.trim() === '' || Number.isNaN(Number(v)) ? null : Number(v));

function Checks<T extends string>({ legend, options, value, onChange, readOnly, empty }: { legend: string; options: { value: T; label: string }[]; value: T[]; onChange: (v: T[]) => void; readOnly: boolean; empty?: string }) {
  return (
    <fieldset className="fieldset rule-checks">
      <legend className="field__label">{legend}</legend>
      {options.length === 0 ? <span className="caption">{empty}</span> : null}
      {options.map((o) => (
        <label key={o.value} className="check">
          <input type="checkbox" checked={value.includes(o.value)} disabled={readOnly} onChange={(e) => onChange(e.target.checked ? [...value, o.value] : value.filter((x) => x !== o.value))} />
          {o.label}
        </label>
      ))}
    </fieldset>
  );
}

/**
 * The rules of one item. A rule starts when the answer meets its condition and then shows
 * follow-up questions, asks for a photo or a comment, notifies people or skips sections. Follow-ups
 * and skipped sections must come later in the checklist, so the checklist reads top to bottom.
 */
export function RulesEditor({ item, laterItems, laterSections, base, errors, readOnly, onChange }: { item: TemplateItem; laterItems: TemplateItem[]; laterSections: TemplateSection[]; base: string; errors: Record<string, string>; readOnly: boolean; onChange: (rules: ItemRule[]) => void }) {
  const { users } = useLookups();
  const rules = item.rules ?? [];
  const conditions = conditionsFor(item);
  if (conditions.length === 0) return null;
  const set = (n: number, patch: Partial<ItemRule>) => onChange(rules.map((r, i) => (i === n ? { ...r, ...patch } : r)));
  return (
    <div className="rules">
      <div className="rules__head">
        <span className="field__label">Conditional logic</span>
        {readOnly || rules.length >= 10 ? null : (
          <Button variant="ghost" size="sm" icon="plus" onClick={() => onChange([...rules, newRule(item)])}>
            Add rule
          </Button>
        )}
      </div>
      {rules.length === 0 ? <p className="caption">No rules. A rule can show follow-up questions, ask for a photo or a comment, notify people or skip sections, depending on the answer.</p> : null}
      {rules.map((rule, n) => {
        const f = `${base}.rules.${n}`;
        const err = (k: string) => errors[`${f}.${k}`];
        return (
          <div key={rule.id || n} className="rule" role="group" aria-label={`Rule ${n + 1}`}>
            <div className="rule__when">
              <Field label={`Rule ${n + 1}: when`} error={err('when') ?? errors[f]}>
                {(p) => <Select {...p} disabled={readOnly} value={rule.when} options={conditions.map((c) => ({ value: c, label: CONDITION_LABEL[c] }))} onChange={(e) => set(n, { when: e.target.value as RuleCondition })} />}
              </Field>
              {rule.when === 'Below' || rule.when === 'Above' ? (
                <Field label="Value" error={err('value')}>
                  {(p) => <TextInput {...p} type="number" inputMode="decimal" readOnly={readOnly} value={rule.value ?? ''} onChange={(e) => set(n, { value: num(e.target.value) })} />}
                </Field>
              ) : null}
              {rule.when === 'Outside' ? (
                <>
                  <Field label="From" optional error={err('min')}>
                    {(p) => <TextInput {...p} type="number" inputMode="decimal" readOnly={readOnly} value={rule.min ?? ''} onChange={(e) => set(n, { min: num(e.target.value) })} />}
                  </Field>
                  <Field label="To" optional error={err('max')}>
                    {(p) => <TextInput {...p} type="number" inputMode="decimal" readOnly={readOnly} value={rule.max ?? ''} onChange={(e) => set(n, { max: num(e.target.value) })} />}
                  </Field>
                </>
              ) : null}
              {readOnly ? null : (
                <Button variant="ghost" size="sm" iconOnly icon="trash" aria-label={`Remove rule ${n + 1}`} onClick={() => onChange(rules.filter((_, i) => i !== n))} />
              )}
            </div>
            {rule.when === 'Choice' ? (
              <>
                <Checks legend="Answers" readOnly={readOnly} options={item.choices.map((c) => ({ value: c.id, label: c.text.en || '(no text yet)' }))} value={rule.choiceIds} onChange={(choiceIds) => set(n, { choiceIds })} />
                {err('choiceIds') ? <span className="field__error">{err('choiceIds')}</span> : null}
              </>
            ) : null}
            <div className="rule__then">
              <span className="rule__label">then</span>
              <Checks legend="Show follow-up questions" readOnly={readOnly} empty="Add questions after this one to show them." options={laterItems.map((x) => ({ value: x.id, label: x.text.en || '(no text yet)' }))} value={rule.showItemIds} onChange={(showItemIds) => set(n, { showItemIds })} />
              {err('showItemIds') ? <span className="field__error">{err('showItemIds')}</span> : null}
              <div className="check-row">
                <label className="check">
                  <input type="checkbox" checked={rule.requirePhoto} disabled={readOnly} onChange={(e) => set(n, { requirePhoto: e.target.checked })} />
                  Require a photo
                </label>
                <label className="check">
                  <input type="checkbox" checked={rule.requireComment} disabled={readOnly} onChange={(e) => set(n, { requireComment: e.target.checked })} />
                  Require a comment
                </label>
              </div>
              <Checks legend="Notify (in the app and by e-mail, as each person chose)" readOnly={readOnly} options={RULE_ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] ?? r }))} value={rule.notifyRoles} onChange={(notifyRoles) => set(n, { notifyRoles })} />
              <div className="rule__users">
                {rule.notifyUserIds.map((id) => (
                  <span key={id} className="rule__user">
                    {users.find((u) => u.id === id)?.name ?? 'Unknown user'}
                    {readOnly ? null : <Button variant="ghost" size="sm" iconOnly icon="x" aria-label={`Do not notify ${users.find((u) => u.id === id)?.name ?? ''}`} onClick={() => set(n, { notifyUserIds: rule.notifyUserIds.filter((x) => x !== id) })} />}
                  </span>
                ))}
                {readOnly ? null : (
                  <Field label="Also notify" optional error={err('notifyUserIds')}>
                    {(p) => (
                      <Select
                        {...p}
                        value=""
                        placeholder="Add a person…"
                        options={users.filter((u) => !rule.notifyUserIds.includes(u.id)).map((u) => ({ value: u.id, label: u.name }))}
                        onChange={(e) => e.target.value && set(n, { notifyUserIds: [...rule.notifyUserIds, e.target.value] })}
                      />
                    )}
                  </Field>
                )}
              </div>
              <Checks legend="Skip sections" readOnly={readOnly} empty="Only later sections can be skipped." options={laterSections.map((s) => ({ value: s.id, label: s.title.en || '(no title yet)' }))} value={rule.skipSectionIds} onChange={(skipSectionIds) => set(n, { skipSectionIds })} />
              {err('skipSectionIds') ? <span className="field__error">{err('skipSectionIds')}</span> : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}
