import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { permissions, qk, useApi, useLookups, useMe } from '../../app/context';
import { Button, Card, CardTitle, EmptyState, ErrorState, Field, Modal, PageTopBar, Pill, Segmented, Select, SkeletonRows, TextInput, Textarea, useToast } from '../../components';
import { ITEM_TYPES, SEVERITIES, type ItemType, type ResultRule, type SamplingSettings, type Template, type TemplateInput, type HowToCheckRef, type TemplateItem, type TemplateScoring, type TemplateSection, type Text } from '../../api/types';
import { isScored, normalizeContent, usesScore } from '../../lib/checklist';
import { RulesEditor } from './RulesEditor';
import { AQL_VALUES } from '../../lib/aql';
import { fieldErrors } from '../../lib/errors';
import { formatDateTime } from '../../lib/dates';
import { useUnsavedChanges } from '../../lib/appUpdate';
import { useText } from '../../i18n';
import { ITEM_TYPE_LABEL, SAMPLING_LABEL, STATUS_TONE } from './labels';

type Errors = Record<string, string>;

const toInput = (t: Template): TemplateInput => ({
  name: t.name,
  description: t.description,
  inspectionTypeIds: t.inspectionTypeIds,
  productTypeIds: t.productTypeIds,
  sampling: t.sampling,
  content: normalizeContent(structuredClone(t.content)),
});

/** A new id that stays unique while editing, so rules can point at items added before saving. */
const tempId = () => `n${Math.random().toString(36).slice(2, 10)}`;
const blankText = (): Text => ({ en: '', da: '', pl: '', it: '' });
const newItem = (): TemplateItem => ({ id: tempId(), type: 'PassFail', text: blankText(), help: null, required: true, photoOnFail: true, photoRequired: false, severity: 'Major', nominal: null, min: null, max: null, unit: null, choices: [], points: 1, rules: [] });
const DEFAULT_SCORING: TemplateScoring = { rule: 'Defects', passPercent: null };
const num = (v: string): number | null => (v.trim() === '' || Number.isNaN(Number(v)) ? null : Number(v));

/** The checklist editor (drafts) and read-only view (published and retired versions). */
export function TemplateEditor() {
  const { id = '' } = useParams();
  const api = useApi();
  const query = useQuery({ queryKey: qk.templates(id), queryFn: () => api.getTemplate(id) });
  if (query.isLoading) {
    return (
      <div className="page">
        <SkeletonRows rows={6} label="Loading" />
      </div>
    );
  }
  if (query.isError || !query.data) {
    return (
      <div className="page">
        <ErrorState onRetry={() => void query.refetch()} />
      </div>
    );
  }
  return <EditorBody key={`${query.data.id}-${query.data.status}`} template={query.data} />;
}

function EditorBody({ template }: { template: Template }) {
  const api = useApi();
  const me = useMe();
  const toast = useToast();
  const navigate = useNavigate();
  const client = useQueryClient();
  const canEdit = permissions(me).canManageTemplates;
  const editable = canEdit && template.status === 'Draft';
  const [draft, setDraft] = useState<TemplateInput>(() => toInput(template));
  const [dirty, setDirty] = useState(false);
  const [errors, setErrors] = useState<Errors>({});

  // No automatic reload to a new app version while the draft has unsaved changes.
  useUnsavedChanges(dirty);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const change = (patch: Partial<TemplateInput>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setDirty(true);
  };

  const refresh = async (t: Template) => {
    client.setQueryData(qk.templates(t.id), t);
    await client.invalidateQueries({ queryKey: qk.templates(), exact: true });
  };
  const onError = (e: unknown) => {
    const fields = fieldErrors(e);
    setErrors(fields);
    if (Object.keys(fields).length === 0) toast.error(e);
    else toast.error(e, 'Some fields need attention.');
  };

  const save = useMutation({
    mutationFn: () => api.updateTemplate(template.id, draft),
    onSuccess: async (t) => {
      setErrors({});
      setDirty(false);
      setDraft(toInput(t));
      await refresh(t);
      toast.show('Draft saved.');
    },
    onError,
  });
  const publish = useMutation({
    mutationFn: async () => {
      if (dirty) await api.updateTemplate(template.id, draft);
      return api.publishTemplate(template.id);
    },
    onSuccess: async (t) => {
      setErrors({});
      setDirty(false);
      await refresh(t);
      toast.show(`Version ${t.version} published.`);
    },
    onError,
  });
  // Release 4 (B8): a checklist no inspection used can be deleted with all its versions.
  const list = useQuery({ queryKey: qk.templates(), queryFn: () => api.getTemplates(), enabled: canEdit });
  const family = (list.data ?? []).filter((x) => x.familyId === template.familyId);
  const unused = family.length > 0 && family.every((x) => x.inspectionCount === 0);
  const [confirm, setConfirm] = useState<'delete' | 'deleteAll' | null>(null);
  const action = useMutation({
    mutationFn: async (kind: 'version' | 'copy' | 'retire' | 'delete' | 'deleteAll') => {
      if (kind === 'version') return api.newTemplateVersion(template.id);
      if (kind === 'copy') return api.copyTemplate(template.id);
      if (kind === 'retire') return api.retireTemplate(template.id);
      if (kind === 'deleteAll') await api.deleteTemplateFamily(template.id);
      else await api.deleteTemplate(template.id);
      return null;
    },
    onSuccess: async (t, kind) => {
      setConfirm(null);
      await client.invalidateQueries({ queryKey: qk.templates() });
      if (kind === 'deleteAll') toast.show('Checklist deleted.');
      if (t) navigate(`/templates/${t.id}`);
      else navigate('/templates');
    },
    onError: (e) => {
      setConfirm(null);
      toast.error(e);
    },
  });

  return (
    <div className="page template-editor">
      <header className="page-head page-head--stack">
        <PageTopBar fallback="/templates">
          {canEdit && editable ? (
            <>
              {unused && family.length > 1 ? (
                <Button size="md" variant="danger" icon="trash" onClick={() => setConfirm('deleteAll')}>
                  Delete checklist
                </Button>
              ) : null}
              <Button size="md" variant="danger" icon="trash" onClick={() => setConfirm('delete')}>
                Delete draft
              </Button>
            </>
          ) : canEdit && unused ? (
            <Button size="md" variant="danger" icon="trash" onClick={() => setConfirm('deleteAll')}>
              Delete checklist
            </Button>
          ) : null}
        </PageTopBar>
        <h1 className="h1">{draft.name || 'Untitled checklist'}</h1>
        <div className="template-editor__meta">
          <Pill tone={STATUS_TONE[template.status]}>{template.status}</Pill>
          <span className="muted">
            Version {template.version}
            {template.publishedAt ? ` · published ${formatDateTime(template.publishedAt)}${template.publishedByName ? ` by ${template.publishedByName}` : ''}` : ''}
          </span>
        </div>
      </header>

      {canEdit ? (
        <div className="toolbar toolbar--sticky">
          {editable ? (
            <>
              <Button size="md" variant="secondary" icon="check" loading={save.isPending} disabled={!dirty} onClick={() => save.mutate()}>
                {dirty ? 'Save draft' : 'Saved'}
              </Button>
              <Button size="md" icon="send" loading={publish.isPending} onClick={() => publish.mutate()}>
                Publish
              </Button>
            </>
          ) : (
            <>
              <Button size="md" icon="edit" loading={action.isPending && action.variables === 'version'} onClick={() => action.mutate('version')}>
                New version
              </Button>
              <Button size="md" variant="secondary" icon="docPlus" onClick={() => action.mutate('copy')}>
                Copy as new checklist
              </Button>
              {template.status === 'Published' ? (
                <Button size="md" variant="ghost" icon="archive" onClick={() => action.mutate('retire')}>
                  Retire
                </Button>
              ) : null}
            </>
          )}
        </div>
      ) : null}
      {canEdit && list.data && !unused ? <p className="caption">This checklist has been used by inspections, so it cannot be deleted. Retire it when it should no longer be used.</p> : null}
      {confirm ? (
        <Modal
          title={confirm === 'deleteAll' ? 'Delete the checklist?' : 'Delete this draft?'}
          onClose={() => setConfirm(null)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirm(null)}>
                Cancel
              </Button>
              <Button variant="danger" icon="trash" loading={action.isPending} onClick={() => action.mutate(confirm)}>
                {confirm === 'deleteAll' ? 'Delete checklist' : 'Delete draft'}
              </Button>
            </>
          }
        >
          <p>
            {confirm === 'deleteAll'
              ? `“${template.name}” and all its ${family.length === 1 ? 'version' : `${family.length} versions`} will be deleted. No inspection has used it. This cannot be undone.`
              : `Version ${template.version} of “${template.name}” will be deleted. Earlier versions are kept. This cannot be undone.`}
          </p>
        </Modal>
      ) : null}

      <GeneralCard value={draft} onChange={change} errors={errors} readOnly={!editable} />
      <SamplingCard value={draft.sampling} onChange={(sampling) => change({ sampling })} errors={errors} readOnly={!editable} />
      <ScoringCard value={draft.content.scoring ?? DEFAULT_SCORING} onChange={(scoring) => change({ content: { ...draft.content, scoring } })} errors={errors} readOnly={!editable} />
      <ContentEditor sections={draft.content.sections} scoring={draft.content.scoring ?? DEFAULT_SCORING} onChange={(sections) => change({ content: { ...draft.content, sections } })} errors={errors} readOnly={!editable} />
    </div>
  );
}

// ----- Texts in four languages -----

function TextField({ label, value, onChange, error, readOnly, multiline }: { label: string; value: Text | null; onChange: (t: Text) => void; error?: string; readOnly?: boolean; multiline?: boolean }) {
  const t = value ?? blankText();
  const translated = [t.da, t.pl, t.it].filter((x) => x && x.trim()).length;
  const [open, setOpen] = useState(false);
  const Control = multiline ? Textarea : TextInput;
  return (
    <div className="text-field">
      <Field
        label={label}
        error={error}
        after={
          <Button variant="ghost" size="sm" type="button" aria-expanded={open} onClick={() => setOpen(!open)} title="Danish, Polish and Italian">
            {`DA PL IT · ${translated}/3`}
          </Button>
        }
      >
        {(p) => <Control {...p} value={t.en} readOnly={readOnly} onChange={(e: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => onChange({ ...t, en: e.target.value })} />}
      </Field>
      {open ? (
        <div className="form-grid text-field__translations">
          {(['da', 'pl', 'it'] as const).map((lang) => (
            <Field key={lang} label={lang.toUpperCase()} optional>
              {(p) => <TextInput {...p} value={t[lang] ?? ''} readOnly={readOnly} placeholder={t.en} onChange={(e) => onChange({ ...t, [lang]: e.target.value })} />}
            </Field>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// ----- General -----

function CheckList({ options, value, onChange, readOnly, allLabel }: { options: { value: string; label: string }[]; value: string[]; onChange: (v: string[]) => void; readOnly?: boolean; allLabel?: string }) {
  return (
    <div className="check-list">
      {allLabel ? (
        <label className="check">
          <input type="checkbox" checked={value.length === 0} disabled={readOnly} onChange={() => onChange([])} />
          {allLabel}
        </label>
      ) : null}
      {options.map((o) => (
        <label key={o.value} className="check">
          <input
            type="checkbox"
            checked={value.includes(o.value)}
            disabled={readOnly}
            onChange={(e) => onChange(e.target.checked ? [...value, o.value] : value.filter((v) => v !== o.value))}
          />
          {o.label}
        </label>
      ))}
    </div>
  );
}

function GeneralCard({ value, onChange, errors, readOnly }: { value: TemplateInput; onChange: (p: Partial<TemplateInput>) => void; errors: Errors; readOnly: boolean }) {
  const { inspectionTypes, productTypes } = useLookups();
  const text = useText();
  return (
    <Card pad>
      <CardTitle>General</CardTitle>
      <Field label="Name" error={errors.name}>
        {(p) => <TextInput {...p} value={value.name} readOnly={readOnly} onChange={(e) => onChange({ name: e.target.value })} />}
      </Field>
      <Field label="Description" optional error={errors.description}>
        {(p) => <Textarea {...p} rows={2} value={value.description ?? ''} readOnly={readOnly} onChange={(e) => onChange({ description: e.target.value })} />}
      </Field>
      <div className="form-grid">
        <fieldset className="fieldset">
          <legend className="field__label">Used for inspection types</legend>
          <CheckList
            options={inspectionTypes.filter((x) => x.isActive || value.inspectionTypeIds.includes(x.id)).map((x) => ({ value: x.id, label: text(x.name) }))}
            value={value.inspectionTypeIds}
            onChange={(inspectionTypeIds) => onChange({ inspectionTypeIds })}
            readOnly={readOnly}
          />
          {errors.inspectionTypeIds ? <span className="field__error">{errors.inspectionTypeIds}</span> : null}
        </fieldset>
        <fieldset className="fieldset">
          <legend className="field__label">For product types</legend>
          <CheckList
            allLabel="All product types"
            options={productTypes.filter((x) => x.isActive || value.productTypeIds.includes(x.id)).map((x) => ({ value: x.id, label: `${x.code} · ${text(x.name)}` }))}
            value={value.productTypeIds}
            onChange={(productTypeIds) => onChange({ productTypeIds })}
            readOnly={readOnly}
          />
        </fieldset>
      </div>
    </Card>
  );
}

// ----- Sampling -----

const METHODS: SamplingSettings['method'][] = ['None', 'Fixed', 'Percent', 'Hundred', 'Aql'];
const aqlOptions = [{ value: '', label: 'Not checked' }, ...AQL_VALUES.map((v) => ({ value: String(v), label: v.toString() }))];

function SamplingCard({ value, onChange, errors, readOnly }: { value: SamplingSettings; onChange: (s: SamplingSettings) => void; errors: Errors; readOnly: boolean }) {
  const set = (patch: Partial<SamplingSettings>) => onChange({ ...value, ...patch });
  return (
    <Card pad>
      <CardTitle>Sampling</CardTitle>
      <Field label="Method">
        {(p) => (
          <Select
            {...p}
            disabled={readOnly}
            options={METHODS.map((m) => ({ value: m, label: SAMPLING_LABEL[m] ?? m }))}
            value={value.method}
            onChange={(e) => set({ method: e.target.value as SamplingSettings['method'] })}
          />
        )}
      </Field>
      {value.method === 'Fixed' ? (
        <Field label="Sample size" error={errors['sampling.fixedSampleSize']}>
          {(p) => <TextInput {...p} type="number" inputMode="numeric" readOnly={readOnly} value={value.fixedSampleSize ?? ''} onChange={(e) => set({ fixedSampleSize: num(e.target.value) })} />}
        </Field>
      ) : null}
      {value.method === 'Percent' ? (
        <Field label="Percent of the lot" error={errors['sampling.samplePercent']}>
          {(p) => <TextInput {...p} type="number" inputMode="decimal" readOnly={readOnly} value={value.samplePercent ?? ''} onChange={(e) => set({ samplePercent: num(e.target.value) })} />}
        </Field>
      ) : null}
      {value.method === 'Aql' ? (
        <>
          <div className="form-grid">
            <Field label="Inspection level" hint="Level II is the normal choice.">
              {() => (
                <Segmented<'I' | 'II' | 'III'>
                  mode="radio"
                  ariaLabel="Inspection level"
                  options={[
                    { value: 'I', label: 'I' },
                    { value: 'II', label: 'II' },
                    { value: 'III', label: 'III' },
                  ]}
                  value={value.aqlLevel}
                  onChange={(aqlLevel) => !readOnly && set({ aqlLevel })}
                />
              )}
            </Field>
            <Field label="Inspection severity">
              {() => (
                <Segmented<'normal' | 'tightened'>
                  mode="radio"
                  ariaLabel="Inspection severity"
                  options={[
                    { value: 'normal', label: 'Normal' },
                    { value: 'tightened', label: 'Tightened' },
                  ]}
                  value={value.aqlTightened ? 'tightened' : 'normal'}
                  onChange={(v) => !readOnly && set({ aqlTightened: v === 'tightened' })}
                />
              )}
            </Field>
          </div>
          <div className="form-grid">
            {(
              [
                ['aqlCritical', 'AQL critical'],
                ['aqlMajor', 'AQL major'],
                ['aqlMinor', 'AQL minor'],
              ] as const
            ).map(([key, label]) => (
              <Field key={key} label={label} error={errors[`sampling.${key}`]}>
                {(p) => <Select {...p} disabled={readOnly} options={aqlOptions} value={value[key] === null ? '' : String(value[key])} onChange={(e) => set({ [key]: num(e.target.value) })} />}
              </Field>
            ))}
          </div>
        </>
      ) : null}
      {value.method !== 'None' ? <SamplingPreview sampling={value} /> : null}
    </Card>
  );
}

function SamplingPreview({ sampling }: { sampling: SamplingSettings }) {
  const api = useApi();
  const [lot, setLot] = useState('1000');
  const lotSize = Number(lot);
  const valid = Number.isInteger(lotSize) && lotSize > 0;
  const preview = useQuery({
    queryKey: qk.templates('sampling', lotSize, sampling),
    queryFn: () => api.previewSampling(lotSize, sampling),
    enabled: valid,
    retry: false,
  });
  return (
    <div className="sampling-preview">
      <Field label="Try a lot size">
        {(p) => <TextInput {...p} type="number" inputMode="numeric" value={lot} onChange={(e) => setLot(e.target.value)} />}
      </Field>
      <div className="sampling-preview__result" aria-live="polite">
        {!valid || preview.isError ? (
          <span className="muted">Enter a lot size and valid sampling settings.</span>
        ) : preview.data ? (
          <>
            <p>
              Inspect <strong>{preview.data.sampleSize ?? '–'}</strong> of {preview.data.lotSize.toLocaleString()} units.
            </p>
            {preview.data.plans.length ? (
              <ul className="plain-list">
                {preview.data.plans.map((p) => (
                  <li key={p.severity}>
                    {p.severity} (AQL {p.aql}): code {p.codeLetter}, n = {p.sampleSize}, accept ≤ {p.accept}, reject ≥ {p.reject}
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}

// ----- Result rule and score (Release 4, P13) -----

const RULE_TEXT: Record<ResultRule, string> = {
  Defects: 'Defects and sampling decide the result (as before): a critical failure or too many nonconformities fail the inspection.',
  Score: 'Only the score decides: the inspection passes when the score reaches the pass mark.',
  Both: 'Both must pass: the score must reach the pass mark, and the defects decide between pass and conditional pass.',
};

function ScoringCard({ value, onChange, errors, readOnly }: { value: TemplateScoring; onChange: (s: TemplateScoring) => void; errors: Errors; readOnly: boolean }) {
  const scored = usesScore(value.rule);
  return (
    <Card pad>
      <CardTitle>Result and score</CardTitle>
      <p className="muted settings-intro">
        Each answered item earns its points: all when it passes, none when it fails, and in proportion for ratings, scales and sliders. N/A and hidden items do not count. A section&apos;s percentage counts with its weight.
      </p>
      <Field label="How the result is decided" error={errors['content.scoring.rule']}>
        {() => (
          <Segmented<ResultRule>
            mode="radio"
            ariaLabel="How the result is decided"
            options={[
              { value: 'Defects', label: 'Defects (AQL)' },
              { value: 'Score', label: 'Score only' },
              { value: 'Both', label: 'Both' },
            ]}
            value={value.rule}
            onChange={(rule) => !readOnly && onChange({ rule, passPercent: usesScore(rule) ? (value.passPercent ?? 80) : null })}
          />
        )}
      </Field>
      <p className="caption">{RULE_TEXT[value.rule]}</p>
      {scored ? (
        <Field label="Pass mark (%)" error={errors['content.scoring.passPercent']} hint="The lowest score that passes, 0 to 100.">
          {(p) => <TextInput {...p} type="number" inputMode="decimal" readOnly={readOnly} value={value.passPercent ?? ''} onChange={(e) => onChange({ ...value, passPercent: num(e.target.value) })} />}
        </Field>
      ) : null}
    </Card>
  );
}

// ----- Sections and items -----

function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const copy = [...list];
  const [x] = copy.splice(from, 1);
  copy.splice(to, 0, x!);
  return copy;
}

function ContentEditor({ sections, scoring, onChange, errors, readOnly }: { sections: TemplateSection[]; scoring: TemplateScoring; onChange: (s: TemplateSection[]) => void; errors: Errors; readOnly: boolean }) {
  const setSection = (i: number, s: TemplateSection) => onChange(sections.map((x, j) => (j === i ? s : x)));
  const itemCount = sections.reduce((n, s) => n + s.items.length, 0);
  return (
    <>
      <Card pad>
        <CardTitle
          action={
            readOnly ? undefined : (
              <Button variant="secondary" size="md" icon="plus" onClick={() => onChange([...sections, { id: tempId(), title: blankText(), weight: 1, items: [newItem()] }])}>
                Add section
              </Button>
            )
          }
        >
          Checklist
        </CardTitle>
        <p className="muted settings-intro">
          {sections.length} sections, {itemCount} items. Every item can take photos; a failed item can ask for one and suggests a defect with its severity. Rules on an item can show follow-up questions, ask for a photo or comment, notify people or skip later sections.
        </p>
        {errors.content ? <p className="field__error">{errors.content}</p> : null}
        {sections.length === 0 ? <EmptyState compact title="No sections yet" /> : null}
      </Card>
      {sections.map((section, si) => (
        <SectionCard
          key={section.id || si}
          section={section}
          index={si}
          count={sections.length}
          scoring={scoring}
          sections={sections}
          errors={errors}
          readOnly={readOnly}
          onChange={(s) => setSection(si, s)}
          onMove={(d) => onChange(move(sections, si, si + d))}
          onRemove={() => onChange(sections.filter((_, j) => j !== si))}
        />
      ))}
    </>
  );
}

function SectionCard({ section, index, count, scoring, sections, errors, readOnly, onChange, onMove, onRemove }: { section: TemplateSection; index: number; count: number; scoring: TemplateScoring; sections: TemplateSection[]; errors: Errors; readOnly: boolean; onChange: (s: TemplateSection) => void; onMove: (d: number) => void; onRemove: () => void }) {
  const base = `content.sections.${index}`;
  const scored = usesScore(scoring.rule);
  const laterSections = sections.slice(index + 1);
  const setItem = (i: number, item: TemplateItem) => onChange({ ...section, items: section.items.map((x, j) => (j === i ? item : x)) });
  return (
    <Card pad className="section-card">
      <div className="section-card__head">
        <span className="section-card__no">{index + 1}</span>
        <div className="section-card__title">
          <TextField label="Section title" value={section.title} readOnly={readOnly} error={errors[`${base}.title.en`]} onChange={(title) => onChange({ ...section, title })} />
          {scored ? (
            <Field label="Section weight" error={errors[`${base}.weight`]} hint="How much the section's percentage counts in the score (0 leaves it out).">
              {(p) => <TextInput {...p} type="number" inputMode="decimal" className="input--short" readOnly={readOnly} value={section.weight ?? 1} onChange={(e) => onChange({ ...section, weight: num(e.target.value) ?? 0 })} />}
            </Field>
          ) : null}
        </div>
        {readOnly ? null : (
          <div className="row-actions">
            <Button variant="ghost" size="sm" iconOnly icon="chevronUp" aria-label="Move section up" disabled={index === 0} onClick={() => onMove(-1)} />
            <Button variant="ghost" size="sm" iconOnly icon="chevronDown" aria-label="Move section down" disabled={index === count - 1} onClick={() => onMove(1)} />
            <Button variant="ghost" size="sm" iconOnly icon="trash" aria-label="Remove section" onClick={onRemove} />
          </div>
        )}
      </div>
      <ol className="item-list">
        {section.items.map((item, ii) => (
          <ItemEditor
            key={item.id || `${index}-${ii}`}
            item={item}
            base={`${base}.items.${ii}`}
            errors={errors}
            readOnly={readOnly}
            first={ii === 0}
            last={ii === section.items.length - 1}
            scored={scored}
            laterItems={[...section.items.slice(ii + 1), ...laterSections.flatMap((x) => x.items)]}
            laterSections={laterSections}
            onChange={(x) => setItem(ii, x)}
            onMove={(d) => onChange({ ...section, items: move(section.items, ii, ii + d) })}
            onRemove={() => onChange({ ...section, items: section.items.filter((_, j) => j !== ii) })}
          />
        ))}
      </ol>
      {readOnly ? null : (
        <Button variant="secondary" size="md" icon="plus" onClick={() => onChange({ ...section, items: [...section.items, newItem()] })}>
          Add item
        </Button>
      )}
    </Card>
  );
}

const YES_NO_DEFAULT = (failOn: 'yes' | 'no' | 'none') => [
  { id: 'yes', text: { en: 'Yes', da: 'Ja', pl: 'Tak', it: 'Sì' }, isFail: failOn === 'yes' },
  { id: 'no', text: { en: 'No', da: 'Nej', pl: 'Nie', it: 'No' }, isFail: failOn === 'no' },
];

/** Sensible settings when the answer type changes. */
function retype(item: TemplateItem, type: ItemType): TemplateItem {
  const choosing = type === 'SingleChoice' || type === 'MultiChoice';
  const next: TemplateItem = { ...item, type, rules: (item.rules ?? []).filter(() => item.type === type) };
  next.choices = choosing ? (item.choices.length >= 2 && (item.type === 'SingleChoice' || item.type === 'MultiChoice') ? item.choices : [{ id: tempId(), text: { ...blankText(), en: 'OK' }, isFail: false }, { id: tempId(), text: { ...blankText(), en: 'Not OK' }, isFail: true }]) : type === 'YesNo' ? YES_NO_DEFAULT('no') : [];
  next.scaleMin = type === 'Scale' ? 1 : type === 'Slider' ? 0 : type === 'Rating' ? 1 : null;
  next.scaleMax = type === 'Rating' ? 5 : type === 'Scale' || type === 'Slider' ? 10 : null;
  next.step = type === 'Slider' ? 1 : null;
  next.passThreshold = type === 'Rating' ? 3 : type === 'Scale' || type === 'Slider' ? 6 : null;
  if (type === 'Info') {
    next.required = false;
    next.photoOnFail = false;
  }
  if (!isScored(type)) next.points = 0;
  else if (!isScored(item.type)) next.points = 1;
  return next;
}

function NumberField({ label, value, onChange, readOnly, error, optional, hint }: { label: string; value: number | null | undefined; onChange: (v: number | null) => void; readOnly: boolean; error?: string; optional?: boolean; hint?: string }) {
  return (
    <Field label={label} optional={optional} error={error} hint={hint}>
      {(p) => <TextInput {...p} type="number" inputMode="decimal" readOnly={readOnly} value={value ?? ''} onChange={(e) => onChange(num(e.target.value))} />}
    </Field>
  );
}

/** The characteristic keys of the product types' specifications (Settings › Product types). */
function useSpecKeys() {
  const api = useApi();
  return useQuery({ queryKey: qk.admin('spec-keys'), queryFn: () => api.getSpecKeys(), staleTime: 60_000 }).data ?? [];
}

/** Release 4 (D1): "How to check" points the inspector to a page of an instruction document. */
function HowToCheckField({ value, onChange, readOnly, error }: { value: HowToCheckRef | null; onChange: (v: HowToCheckRef | null) => void; readOnly: boolean; error?: string }) {
  const api = useApi();
  const library = useQuery({ queryKey: qk.documents('pick'), queryFn: () => api.getDocuments({ status: 'NotRetired', pageSize: 500 }), staleTime: 60_000 });
  const docs = library.data?.items ?? [];
  const options = docs.map((d) => ({ value: d.id, label: `${d.number} · ${d.title}` }));
  if (value && !docs.some((d) => d.id === value.documentId)) options.push({ value: value.documentId, label: library.isLoading ? 'Loading…' : 'A retired or unknown document' });
  return (
    <div className="form-grid">
      <Field label="How to check (optional)" error={error} hint="Shows a link to this page of the document next to the question.">
        {(p) => <Select {...p} disabled={readOnly} placeholder="No document" options={options} value={value?.documentId ?? ''} onChange={(ev) => onChange(ev.target.value ? { documentId: ev.target.value, page: value?.page ?? 1 } : null)} />}
      </Field>
      {value ? (
        <Field label="Page">
          {(p) => <TextInput {...p} type="number" inputMode="numeric" min={1} max={999} readOnly={readOnly} value={String(value.page)} onChange={(ev) => onChange({ ...value, page: Math.max(1, Math.min(999, Math.round(Number(ev.target.value) || 1))) })} />}
        </Field>
      ) : null}
    </div>
  );
}

function ItemEditor({ item, base, errors, readOnly, first, last, scored, laterItems, laterSections, onChange, onMove, onRemove }: { item: TemplateItem; base: string; errors: Errors; readOnly: boolean; first: boolean; last: boolean; scored: boolean; laterItems: TemplateItem[]; laterSections: TemplateSection[]; onChange: (i: TemplateItem) => void; onMove: (d: number) => void; onRemove: () => void }) {
  const set = (patch: Partial<TemplateItem>) => onChange({ ...item, ...patch });
  const choosing = item.type === 'SingleChoice' || item.type === 'MultiChoice';
  const specKeys = useSpecKeys();
  const e = (k: string) => errors[`${base}.${k}`];
  const graded = item.type === 'Rating' || item.type === 'Scale' || item.type === 'Slider';
  const yesNoFail = item.type === 'YesNo' ? (item.choices.find((c) => c.isFail)?.id ?? 'none') : 'none';
  const boundKey = item.specKey ?? '';
  const bound = specKeys.find((k) => k.key === boundKey);
  return (
    <li className="item-editor">
      <div className="item-editor__main">
        <TextField label="Question" value={item.text} readOnly={readOnly} error={e('text.en')} onChange={(text) => set({ text })} />
        <div className="form-grid">
          <Field label="Answer type" error={e('type')}>
            {(p) => (
              <Select
                {...p}
                disabled={readOnly}
                options={[...ITEM_TYPES, ...(item.type === 'Photo' ? (['Photo'] as ItemType[]) : [])].map((x) => ({ value: x, label: ITEM_TYPE_LABEL[x] }))}
                value={item.type}
                onChange={(ev) => onChange(retype(item, ev.target.value as ItemType))}
              />
            )}
          </Field>
          {item.type === 'Info' ? null : (
            <Field label="Severity if failed" error={e('severity')}>
              {(p) => <Select {...p} disabled={readOnly} options={SEVERITIES.map((s) => ({ value: s, label: s }))} value={item.severity} onChange={(ev) => set({ severity: ev.target.value as TemplateItem['severity'] })} />}
            </Field>
          )}
        </div>
        {item.type === 'Measurement' ? (
          <Field label="Limits from the specification" optional error={e('specKey')} hint={bound ? `${bound.name} · defined for ${bound.productTypeCodes.join(', ')}. The limits below apply when the inspected product type has no such characteristic.` : 'Bind to a characteristic of the product type (Settings › Product types) or keep the fixed limits below.'}>
            {(p) => (
              <Select
                {...p}
                disabled={readOnly}
                value={boundKey}
                options={[{ value: '', label: 'Fixed limits (not bound)' }, ...specKeys.map((k) => ({ value: k.key, label: `${k.key} – ${k.name}${k.unit ? ` (${k.unit})` : ''}` })), ...(boundKey && !bound ? [{ value: boundKey, label: `${boundKey} (not in any specification yet)` }] : [])]}
                onChange={(ev) => set({ specKey: ev.target.value || null })}
              />
            )}
          </Field>
        ) : null}
        {item.type === 'Measurement' || item.type === 'Number' || item.type === 'Counter' ? (
          <div className="form-grid form-grid--tight">
            {item.type === 'Measurement' ? <NumberField label={boundKey ? 'Fallback nominal' : 'Nominal'} optional value={item.nominal} readOnly={readOnly} onChange={(nominal) => set({ nominal })} /> : null}
            <NumberField label={boundKey ? 'Fallback min' : 'Min'} optional={item.type !== 'Measurement' || !!boundKey} value={item.min} readOnly={readOnly} error={e('min')} onChange={(min) => set({ min })} />
            <NumberField label={boundKey ? 'Fallback max' : 'Max'} optional={item.type !== 'Measurement' || !!boundKey} value={item.max} readOnly={readOnly} error={e('max')} onChange={(max) => set({ max })} />
            <Field label="Unit" optional>
              {(p) => <TextInput {...p} readOnly={readOnly} maxLength={16} value={item.unit ?? ''} onChange={(ev) => set({ unit: ev.target.value })} />}
            </Field>
          </div>
        ) : null}
        {item.type === 'Rating' ? (
          <div className="form-grid form-grid--tight">
            <Field label="Stars" error={e('scaleMax')}>
              {(p) => <Select {...p} disabled={readOnly} value={String(item.scaleMax ?? 5)} options={[3, 4, 5, 6, 7, 8, 9, 10].map((n) => ({ value: String(n), label: `${n} stars` }))} onChange={(ev) => set({ scaleMax: Number(ev.target.value), passThreshold: Math.min(item.passThreshold ?? 3, Number(ev.target.value)) })} />}
            </Field>
            <Field label="Fails below" optional error={e('passThreshold')} hint="Fewer stars than this fail the item.">
              {(p) => <Select {...p} disabled={readOnly} value={item.passThreshold === null || item.passThreshold === undefined ? '' : String(item.passThreshold)} options={[{ value: '', label: 'Never fails' }, ...Array.from({ length: (item.scaleMax ?? 5) - 1 }, (_, n) => ({ value: String(n + 2), label: `${n + 2} stars` }))]} onChange={(ev) => set({ passThreshold: num(ev.target.value) })} />}
            </Field>
          </div>
        ) : null}
        {item.type === 'Scale' || item.type === 'Slider' ? (
          <>
            <div className="form-grid form-grid--tight">
              {item.type === 'Scale' ? (
                <Field label="From" error={e('scaleMin')}>
                  {(p) => <Select {...p} disabled={readOnly} value={String(item.scaleMin ?? 1)} options={[0, 1].map((n) => ({ value: String(n), label: String(n) }))} onChange={(ev) => set({ scaleMin: Number(ev.target.value) })} />}
                </Field>
              ) : (
                <NumberField label="From" value={item.scaleMin ?? 0} readOnly={readOnly} error={e('scaleMin')} onChange={(v) => set({ scaleMin: v })} />
              )}
              <NumberField label="To" value={item.scaleMax ?? 10} readOnly={readOnly} error={e('scaleMax')} onChange={(v) => set({ scaleMax: v })} />
              {item.type === 'Slider' ? <NumberField label="Step" value={item.step ?? 1} readOnly={readOnly} error={e('step')} onChange={(v) => set({ step: v })} /> : null}
              <NumberField label="Fails below" optional value={item.passThreshold} readOnly={readOnly} error={e('passThreshold')} hint="A lower value fails the item." onChange={(v) => set({ passThreshold: v })} />
            </div>
            <div className="form-grid">
              <TextField label="Label at the low end" value={item.lowLabel ?? null} readOnly={readOnly} onChange={(lowLabel) => set({ lowLabel })} />
              <TextField label="Label at the high end" value={item.highLabel ?? null} readOnly={readOnly} onChange={(highLabel) => set({ highLabel })} />
            </div>
          </>
        ) : null}
        {item.type === 'YesNo' ? (
          <Field label="Which answer fails">
            {() => (
              <Segmented<'no' | 'yes' | 'none'>
                mode="radio"
                ariaLabel="Which answer fails"
                options={[
                  { value: 'no', label: 'No fails' },
                  { value: 'yes', label: 'Yes fails' },
                  { value: 'none', label: 'Neither' },
                ]}
                value={yesNoFail as 'no' | 'yes' | 'none'}
                onChange={(v) => !readOnly && set({ choices: item.choices.length === 2 ? item.choices.map((c) => ({ ...c, isFail: c.id === v })) : YES_NO_DEFAULT(v) })}
              />
            )}
          </Field>
        ) : null}
        {choosing ? (
          <div className="choice-list">
            <span className="field__label">Choices</span>
            {e('choices') ? <span className="field__error">{e('choices')}</span> : null}
            {item.choices.map((c, ci) => (
              <div key={c.id || ci} className="choice-row">
                <TextField label={`Choice ${ci + 1}`} value={c.text} readOnly={readOnly} onChange={(text) => set({ choices: item.choices.map((x, j) => (j === ci ? { ...x, text } : x)) })} />
                <label className="check">
                  <input type="checkbox" checked={c.isFail} disabled={readOnly} onChange={(ev) => set({ choices: item.choices.map((x, j) => (j === ci ? { ...x, isFail: ev.target.checked } : x)) })} />
                  Fails the item
                </label>
                {readOnly ? null : <Button variant="ghost" size="sm" iconOnly icon="x" aria-label={`Remove choice ${ci + 1}`} onClick={() => set({ choices: item.choices.filter((_, j) => j !== ci) })} />}
              </div>
            ))}
            {readOnly ? null : (
              <Button variant="ghost" size="sm" icon="plus" onClick={() => set({ choices: [...item.choices, { id: tempId(), text: blankText(), isFail: false }] })}>
                Add choice
              </Button>
            )}
          </div>
        ) : null}
        <TextField label="Help for the inspector (optional)" value={item.help} readOnly={readOnly} multiline onChange={(help) => set({ help })} />
        <HowToCheckField value={item.howToCheck ?? null} readOnly={readOnly} error={e('howToCheck')} onChange={(howToCheck) => set({ howToCheck })} />
        <div className="check-row">
          {item.type === 'Info' ? null : (
            <label className="check">
              <input type="checkbox" checked={item.required} disabled={readOnly} onChange={(ev) => set({ required: ev.target.checked })} />
              Answer required
            </label>
          )}
          <label className="check">
            <input type="checkbox" checked={!!item.photoRequired} disabled={readOnly} onChange={(ev) => set({ photoRequired: ev.target.checked })} />
            Photo required
          </label>
          {item.type === 'Info' || !isScored(item.type) ? null : (
            <label className="check">
              <input type="checkbox" checked={item.photoOnFail} disabled={readOnly} onChange={(ev) => set({ photoOnFail: ev.target.checked })} />
              Photo required when failed
            </label>
          )}
          {scored && isScored(item.type) ? (
            <Field label="Points" error={e('points')} className="field--inline">
              {(p) => <TextInput {...p} type="number" inputMode="decimal" className="input--short" readOnly={readOnly} value={item.points ?? 1} onChange={(ev) => set({ points: num(ev.target.value) ?? 0 })} />}
            </Field>
          ) : null}
        </div>
        {graded || isScored(item.type) ? <RulesEditor item={item} laterItems={laterItems} laterSections={laterSections} base={base} errors={errors} readOnly={readOnly} onChange={(rules) => set({ rules })} /> : null}
      </div>
      {readOnly ? null : (
        <div className="row-actions row-actions--column">
          <Button variant="ghost" size="sm" iconOnly icon="chevronUp" aria-label="Move item up" disabled={first} onClick={() => onMove(-1)} />
          <Button variant="ghost" size="sm" iconOnly icon="chevronDown" aria-label="Move item down" disabled={last} onClick={() => onMove(1)} />
          <Button variant="ghost" size="sm" iconOnly icon="trash" aria-label="Remove item" onClick={onRemove} />
        </div>
      )}
    </li>
  );
}
