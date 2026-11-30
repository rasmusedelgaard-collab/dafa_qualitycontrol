import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { DISCIPLINE_STATUSES, LANGUAGES, type Capa, type CapaDiscipline, type CapaDisciplineInput, type DisciplineStatus, type LanguageCode } from '../../api/types';
import { useApi } from '../../app/context';
import { Button, Card, CardTitle, Field, Modal, Pill, Segmented, Select, Textarea, useToast } from '../../components';
import { useI18n, useT, type MessageKey } from '../../i18n';
import { formatDate, formatDateTime } from '../../lib/dates';
import { fieldErrors, isConflict } from '../../lib/errors';
import { saveBlob, type Tone } from '../../lib/format';
import { useOwnerOptions } from './labels';

const DISCIPLINE_TONE: Record<DisciplineStatus, Tone> = { NotStarted: 'gray', InProgress: 'blue', Done: 'green' };

/** "D4 Root cause" in the user's language. */
const disciplineName = (step: number, t: (k: MessageKey) => string) => `D${step} ${t(`eightD.d${step}` as MessageKey)}`;

/**
 * Release 4 (P07): the optional 8D report of a CAPA. Each discipline has an owner, a due date, a
 * status and its text; D1–D7 are done before verification and D8 before the CAPA is closed.
 */
export function EightDCard({ capa: c, onDone, onConflict }: { capa: Capa; onDone: (c: Capa) => void; onConflict: (e: unknown) => void }) {
  const api = useApi();
  const t = useT();
  const toast = useToast();
  const [editing, setEditing] = useState<CapaDiscipline | null>(null);
  const [stopping, setStopping] = useState(false);
  const onError = (e: unknown) => (isConflict(e) ? onConflict(e) : toast.error(e));
  const start = useMutation({ mutationFn: () => api.startEightD(c.id, c.version), onSuccess: onDone, onError });
  const stop = useMutation({ mutationFn: () => api.stopEightD(c.id, c.version), onSuccess: (x) => (setStopping(false), onDone(x)), onError });
  const rows = c.disciplines ?? [];
  const done = rows.filter((d) => d.status === 'Done').length;

  if (!c.eightD) {
    if (!c.can.canStartEightD) return null;
    return (
      <Card pad className="eightd">
        <CardTitle
          action={
            <Button size="sm" variant="secondary" icon="list" loading={start.isPending} onClick={() => start.mutate()}>
              {t('eightD.start')}
            </Button>
          }
        >
          {t('eightD.title')}
        </CardTitle>
        <p className="secondary">{t('eightD.intro')}</p>
      </Card>
    );
  }
  return (
    <Card pad className="eightd">
      <CardTitle
        action={
          c.can.canStopEightD ? (
            <Button size="sm" variant="ghost" onClick={() => setStopping(true)}>
              {t('eightD.stop')}
            </Button>
          ) : null
        }
      >
        {t('eightD.title')}
      </CardTitle>
      <p className="caption capa-progress">{t('eightD.progress', { done, total: rows.length })}</p>
      <ol className="eightd-list">
        {rows.map((d) => (
          <li key={d.id} className={`eightd-step eightd-step--${d.status === 'Done' ? 'done' : d.status === 'InProgress' ? 'active' : 'todo'}`}>
            <div className="eightd-step__head">
              <strong>{disciplineName(d.step, t)}</strong>
              <span className="eightd-step__pills">
                <Pill small tone={DISCIPLINE_TONE[d.status]}>
                  {t(`eightD.status.${d.status}` as MessageKey)}
                </Pill>
                {d.overdue ? (
                  <Pill small tone="red">
                    {t('capa.overdue')}
                  </Pill>
                ) : null}
              </span>
            </div>
            <p className="caption">
              {[d.ownerName ?? t('eightD.noOwner'), d.dueDate ? `${t('capa.due')} ${formatDate(d.dueDate)}` : null].filter(Boolean).join(' · ')}
              {d.step === 1 && d.teamNames.length ? ` · ${t('eightD.team')}: ${d.teamNames.join(', ')}` : ''}
            </p>
            {d.text ? <p className="capa-text eightd-step__text">{d.text}</p> : <p className="muted">{t(`eightD.help${d.step}` as MessageKey)}</p>}
            {d.completedAt ? <p className="caption">{t('capa.doneBy', { time: formatDateTime(d.completedAt), name: d.completedByName ?? '' })}</p> : null}
            {d.canEdit || d.canAssign ? (
              <div className="capa-action__buttons">
                <Button size="sm" variant="secondary" icon="edit" onClick={() => setEditing(d)}>
                  {t('capa.edit')}
                </Button>
              </div>
            ) : null}
          </li>
        ))}
      </ol>
      {editing ? <DisciplineDialog capa={c} discipline={editing} onDone={(x) => (setEditing(null), onDone(x))} onConflict={(e) => (setEditing(null), onConflict(e))} onClose={() => setEditing(null)} /> : null}
      {stopping ? (
        <Modal
          title={t('eightD.stop')}
          onClose={() => setStopping(false)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setStopping(false)}>
                {t('common.cancel')}
              </Button>
              <Button variant="danger" loading={stop.isPending} onClick={() => stop.mutate()}>
                {t('eightD.stop')}
              </Button>
            </>
          }
        >
          <p>{t('eightD.stopConfirm')}</p>
        </Modal>
      ) : null}
    </Card>
  );
}

/** Text and status of one discipline; owner, due date and (D1) the team for those who assign. */
function DisciplineDialog({ capa: c, discipline: d, onDone, onConflict, onClose }: { capa: Capa; discipline: CapaDiscipline; onDone: (c: Capa) => void; onConflict: (e: unknown) => void; onClose: () => void }) {
  const api = useApi();
  const t = useT();
  const toast = useToast();
  const owners = useOwnerOptions(c.siteId, d.ownerId);
  const [text, setText] = useState(d.text ?? '');
  const [status, setStatus] = useState<DisciplineStatus>(d.status);
  const [ownerId, setOwnerId] = useState(d.ownerId ?? '');
  const [dueDate, setDueDate] = useState(d.dueDate ?? '');
  const [team, setTeam] = useState<string[]>(d.teamUserIds);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => {
      const input: CapaDisciplineInput = {};
      if (d.canEdit) {
        input.text = text.trim();
        input.status = status;
      }
      if (d.canAssign) {
        input.ownerId = ownerId || null;
        input.dueDate = dueDate || null;
        if (d.step === 1) input.teamUserIds = team;
      }
      return api.updateDiscipline(c.id, d.step, input);
    },
    onSuccess: onDone,
    onError: (e) => {
      if (isConflict(e)) return onConflict(e);
      const fields = fieldErrors(e);
      setErrors(fields);
      if (Object.keys(fields).length === 0) toast.error(e);
    },
  });
  return (
    <Modal
      title={disciplineName(d.step, t)}
      subtitle={`${c.number} · ${c.title}`}
      onClose={onClose}
      onSubmit={() => save.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" icon="check" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <p className="caption">{t(`eightD.help${d.step}` as MessageKey)}</p>
      {d.canEdit ? (
        <>
          <Field label={t('eightD.text')} error={errors.text} optional={status !== 'Done'}>
            {(p) => <Textarea {...p} rows={5} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} />}
          </Field>
          <Field label={t('inspect.status')} error={errors.status}>
            {() => <Segmented mode="radio" block ariaLabel={t('inspect.status')} options={DISCIPLINE_STATUSES.map((s) => ({ value: s, label: t(`eightD.status.${s}` as MessageKey) }))} value={status} onChange={setStatus} />}
          </Field>
        </>
      ) : null}
      {d.canAssign ? (
        <div className="form-row">
          <Field label={t('capa.owner')} error={errors.ownerId}>
            {(p) => <Select {...p} placeholder={t('eightD.noOwner')} options={owners} value={ownerId} onChange={(e) => setOwnerId(e.target.value)} />}
          </Field>
          <Field label={t('capa.dueDate')} error={errors.dueDate} optional>
            {(p) => <input {...p} type="date" className="input" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />}
          </Field>
        </div>
      ) : null}
      {d.canAssign && d.step === 1 ? (
        <fieldset className="eightd-team">
          <legend className="field__label">{t('eightD.team')}</legend>
          {owners.map((o) => (
            <label key={o.value} className="check">
              <input type="checkbox" checked={team.includes(o.value)} onChange={(e) => setTeam((x) => (e.target.checked ? [...x, o.value] : x.filter((y) => y !== o.value)))} /> {o.label}
            </label>
          ))}
        </fieldset>
      ) : null}
    </Modal>
  );
}

/** Download the CAPA report (with the 8D when there is one) as a PDF in a chosen language. */
export function CapaReportCard({ capa: c }: { capa: Capa }) {
  const api = useApi();
  const { language, t } = useI18n();
  const toast = useToast();
  const [lang, setLang] = useState<LanguageCode>(language);
  const download = useMutation({ mutationFn: () => api.downloadCapaReport(c.id, lang), onSuccess: (f) => saveBlob(f.blob, f.fileName), onError: (e) => toast.error(e) });
  return (
    <Card pad className="run-report">
      <CardTitle>{t('report.title')}</CardTitle>
      <div className="run-report__row">
        <Select aria-label={t('report.language')} value={lang} onChange={(e) => setLang(e.target.value as LanguageCode)} options={LANGUAGES.map((l) => ({ value: l.code, label: l.label }))} />
        <Button variant="secondary" icon="download" loading={download.isPending} onClick={() => download.mutate()}>
          {t('report.download')}
        </Button>
      </div>
      <p className="caption">{c.eightD ? t('eightD.reportNote') : t('capa.reportNote')}</p>
    </Card>
  );
}
