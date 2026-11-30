import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useApi } from '../../app/context';
import { useAiStatus } from './aiStatus';
import type { DefectTypeSuggestion, Id, RootCauseSuggestion } from '../../api/types';
import { Button, Card, CardTitle, Field, Icon, Pill, Textarea, useToast } from '../../components';
import { useT, type MessageKey } from '../../i18n';

// Release 4, batch I (P24): AI assistance for DAFA users. Hidden unless an administrator switched it
// on and an AI service is set up on the server; supplier users never ask for it. Suggestions are
// proposals: nothing is filled in until the user picks one, and saving it is recorded in the audit log.

export function DemoMark() {
  const t = useT();
  return (
    <span className="ai-demo" title={t('ai.demoHint')}>
      <Pill small tone="amber">
        {t('ai.demo')}
      </Pill>
    </span>
  );
}

/** Under the defect description: suggests defect types from the text; picking one fills the type. */
export function DefectTypeSuggest({ inspectionId, itemId, text, chosenId, onPick }: { inspectionId: Id; itemId: string | null; text: string; chosenId: string; onPick: (s: DefectTypeSuggestion) => void }) {
  const api = useApi();
  const t = useT();
  const toast = useToast();
  const status = useAiStatus();
  const [result, setResult] = useState<{ suggestions: DefectTypeSuggestion[]; demo: boolean } | null>(null);
  const ask = useMutation({ mutationFn: () => api.suggestDefectTypes({ inspectionId, itemId, text: text.trim() }), onSuccess: setResult, onError: (e) => toast.error(e) });
  if (!status?.defectSuggestions) return null;
  const tooShort = text.trim().length < 3;
  return (
    <div className="ai-box" aria-live="polite">
      <div className="ai-box__head">
        <Button variant="tint" size="sm" icon="sparkle" loading={ask.isPending} disabled={tooShort} onClick={() => ask.mutate()}>
          {ask.isPending ? t('ai.suggesting') : t('ai.suggestType')}
        </Button>
        {status.demo ? <DemoMark /> : null}
      </div>
      {tooShort && !result ? <p className="caption">{t('ai.describeFirst')}</p> : null}
      {result ? (
        result.suggestions.length === 0 ? (
          <p className="caption">{t('ai.noneFits')}</p>
        ) : (
          <>
            <ul className="ai-list" aria-label={t('ai.suggestionsFor')}>
              {result.suggestions.map((s) => (
                <li key={s.defectTypeId} className="ai-list__item">
                  <span className="ai-list__text">
                    <strong>
                      {s.code} · {s.name}
                    </strong>
                    <span className="caption">
                      {s.categoryName} · {t(`severity.${s.severity}` as MessageKey)}
                    </span>
                    {s.reason ? <span className="caption">{s.reason}</span> : null}
                  </span>
                  {chosenId === s.defectTypeId ? (
                    <span className="ai-list__chosen">
                      <Icon name="check" size={14} /> {t('ai.used')}
                    </span>
                  ) : (
                    <Button variant="secondary" size="sm" onClick={() => onPick(s)}>
                      {t('ai.use')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            <p className="caption">{result.demo ? t('ai.demoHint') : t('ai.proposal')}</p>
          </>
        )
      ) : null}
    </div>
  );
}

/** Card on a CAPA (and its 8D) when root-cause suggestions are on and the user may change the CAPA. */
export function RootCauseCard({ capaId, canEdit, onUseRootCause, onAddAction }: { capaId: Id; canEdit: boolean; onUseRootCause: (text: string) => void; onAddAction?: (a: RootCauseSuggestion['actions'][number]) => void }) {
  const t = useT();
  const status = useAiStatus();
  if (!canEdit || !status?.rootCauseSuggestions) return null;
  return (
    <Card pad className="ai-card">
      <CardTitle action={status.demo ? <DemoMark /> : null}>
        <span className="ai-card__title">
          <Icon name="sparkle" size={16} /> {t('ai.rootCauseTitle')}
        </span>
      </CardTitle>
      <RootCauseSuggest capaId={capaId} onUseRootCause={onUseRootCause} onAddAction={onAddAction} />
    </Card>
  );
}

/** On a CAPA (and its 8D): a 5-why chain, a root cause and actions to start from. */
export function RootCauseSuggest({ capaId, onUseRootCause, onAddAction }: { capaId: Id; onUseRootCause: (text: string) => void; onAddAction?: (a: RootCauseSuggestion['actions'][number]) => void }) {
  const api = useApi();
  const t = useT();
  const toast = useToast();
  const [notes, setNotes] = useState('');
  const [result, setResult] = useState<RootCauseSuggestion | null>(null);
  const ask = useMutation({ mutationFn: () => api.suggestRootCause(capaId, notes.trim() || undefined), onSuccess: setResult, onError: (e) => toast.error(e) });
  return (
    <div className="stack ai-root" aria-live="polite">
      <p className="caption">{t('ai.rootCauseIntro')}</p>
      <Field label={t('ai.notes')} optional hint={t('ai.notesHint')}>
        {(p) => <Textarea {...p} rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />}
      </Field>
      <div>
        <Button variant="tint" size="md" icon="sparkle" loading={ask.isPending} onClick={() => ask.mutate()}>
          {ask.isPending ? t('ai.suggesting') : result ? t('ai.again') : t('ai.suggestRootCause')}
        </Button>
      </div>
      {result ? (
        <div className="ai-result">
          {result.demo ? <p className="caption">{t('ai.demoHint')}</p> : null}
          {result.whys.length > 0 ? (
            <>
              <h4 className="ai-result__head">{t('ai.whys')}</h4>
              <ol className="ai-whys">
                {result.whys.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ol>
            </>
          ) : null}
          {result.rootCause ? (
            <>
              <h4 className="ai-result__head">{t('ai.rootCause')}</h4>
              <p className="capa-text">{result.rootCause}</p>
              <div>
                <Button variant="secondary" size="sm" onClick={() => onUseRootCause(result.rootCause)}>
                  {t('ai.useRootCause')}
                </Button>
              </div>
            </>
          ) : null}
          {result.actions.length > 0 ? (
            <>
              <h4 className="ai-result__head">{t('ai.actions')}</h4>
              <ul className="ai-list">
                {result.actions.map((a, i) => (
                  <li key={i} className="ai-list__item">
                    <span className="ai-list__text">
                      <strong>{t(`capa.kind.${a.kind}` as MessageKey)}</strong>
                      <span>{a.description}</span>
                    </span>
                    {onAddAction ? (
                      <Button variant="secondary" size="sm" onClick={() => onAddAction(a)}>
                        {t('ai.addAction')}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          {!result.demo ? <p className="caption">{t('ai.proposal')}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
