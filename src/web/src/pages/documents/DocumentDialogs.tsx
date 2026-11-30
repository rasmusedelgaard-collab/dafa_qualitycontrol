import { useRef, useState, type DragEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DocumentFile, DocumentKind, DocumentLanguage, DocumentLinkInput, DocumentRevision, DocumentTarget, Id, InstructionDocument, RevisionChangeKind } from '../../api/types';
import { permissions, qk, useApi, useLookups, useMe, useSites } from '../../app/context';
import { Button, Field, Icon, Modal, SearchSelect, Select, Textarea, TextInput, useToast } from '../../components';
import { useI18n, useT, useText, type MessageKey } from '../../i18n';
import { fieldErrors, isConflict } from '../../lib/errors';
import { DOC_KINDS, FileBadge, fileSize, kindLabel, LANGUAGE_LABEL } from './labels';

const LANGS: DocumentLanguage[] = ['en', 'da', 'pl', 'it', 'zh'];
const ACCEPT = '.pdf,.docx,.xlsx,.jpg,.jpeg,.png,.heic,application/pdf,image/jpeg,image/png,image/heic';
const utcToday = () => new Date().toISOString().slice(0, 10);

/** 400 field errors at the fields, 409 to the caller (it reloads), anything else as a toast. */
function useFormErrors(onConflict?: () => void) {
  const toast = useToast();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const onError = (e: unknown) => {
    if (isConflict(e) && onConflict) return onConflict();
    const fields = fieldErrors(e);
    setErrors(fields);
    if (Object.keys(fields).length === 0) toast.error(e);
  };
  return { errors, setErrors, onError };
}

/** The next revision letter (A → B, Z → AA); empty when the last one is not letters. */
function nextLetter(previous: string | null | undefined): string {
  if (!previous) return 'A';
  const p = previous.trim().toUpperCase();
  if (!/^[A-Z]{1,3}$/.test(p)) return '';
  const chars = [...p];
  for (let i = chars.length - 1; i >= 0; i--) {
    if (chars[i] !== 'Z') {
      chars[i] = String.fromCharCode(chars[i]!.charCodeAt(0) + 1);
      return chars.join('');
    }
    chars[i] = 'A';
  }
  return 'A' + chars.join('');
}

function Check({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {label}
        {hint ? <span className="caption"> {hint}</span> : null}
      </span>
    </label>
  );
}

/** New document: title, kind, site (or group), sharing; revision A starts as a draft. */
export function NewDocumentDialog({ links, onClose, onCreated }: { links?: DocumentLinkInput[]; onClose: () => void; onCreated: (d: InstructionDocument) => void }) {
  const api = useApi();
  const me = useMe();
  const t = useT();
  const client = useQueryClient();
  const sites = useSites();
  const { errors, onError } = useFormErrors();
  const perms = permissions(me);
  const own = me.seesAllSites ? sites : sites.filter((s) => me.siteIds.includes(s.id));
  const canGroup = perms.isAdmin || (me.roles.includes('QcManager') && me.seesAllSites);
  const siteOpts = [...own.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` })), ...(canGroup ? [{ value: 'group', label: t('doc.groupAll') }] : [])];
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<DocumentKind>('WorkInstruction');
  const [site, setSite] = useState(siteOpts[0]?.value ?? '');
  const [share, setShare] = useState(false);
  const create = useMutation({
    mutationFn: () => api.createDocument({ title: title.trim(), kind, siteId: site === 'group' ? null : site, shareWithSupplier: share, links }),
    onSuccess: (d) => {
      void client.invalidateQueries({ queryKey: qk.documents() });
      onCreated(d);
      onClose();
    },
    onError,
  });
  return (
    <Modal
      title={t('doc.new')}
      subtitle={t('doc.newHint')}
      onClose={onClose}
      onSubmit={() => create.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" loading={create.isPending}>
            {t('doc.create')}
          </Button>
        </>
      }
    >
      <Field label={t('doc.fTitle')} error={errors.title}>
        {(p) => <TextInput {...p} value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} />}
      </Field>
      <div className="form-grid">
        <Field label={t('doc.kind')} error={errors.kind}>
          {(p) => <Select {...p} options={DOC_KINDS.map((k) => ({ value: k, label: kindLabel(t, k) }))} value={kind} onChange={(e) => setKind(e.target.value as DocumentKind)} />}
        </Field>
        <Field label={t('common.site')} error={errors.siteId}>
          {(p) => <Select {...p} options={siteOpts} value={site} onChange={(e) => setSite(e.target.value)} />}
        </Field>
      </div>
      <p className="caption">{kind === 'WorkInstruction' ? t('doc.readRequiredHint') : t('doc.readNotRequiredHint')}</p>
      <Check label={t('doc.shareWithSupplier')} hint={t('doc.shareHint')} checked={share} onChange={setShare} />
    </Modal>
  );
}

/** Title, kind, owner, other sites, sharing and review cycle. */
export function EditDocumentDialog({ doc, onClose, onDone, onConflict }: { doc: InstructionDocument; onClose: () => void; onDone: (d: InstructionDocument) => void; onConflict: () => void }) {
  const api = useApi();
  const t = useT();
  const { sites, users } = useLookups();
  const { errors, onError } = useFormErrors(onConflict);
  const [title, setTitle] = useState(doc.title);
  const [kind, setKind] = useState<DocumentKind>(doc.kind);
  const [ownerId, setOwnerId] = useState(doc.ownerId);
  const [usedAt, setUsedAt] = useState<Id[]>(doc.usedAtSiteIds);
  const [share, setShare] = useState(doc.shareWithSupplier);
  const [months, setMonths] = useState(String(doc.reviewMonths));
  const owners = users.filter((u) => u.roles.includes('QcManager') || u.roles.includes('Admin') || u.id === doc.ownerId).sort((a, b) => a.name.localeCompare(b.name));
  const save = useMutation({
    mutationFn: () => api.updateDocument(doc.id, { version: doc.version, title: title.trim(), kind, ownerId, usedAtSiteIds: usedAt, shareWithSupplier: share, reviewMonths: Number(months) || 0 }),
    onSuccess: (d) => (onDone(d), onClose()),
    onError,
  });
  return (
    <Modal
      title={t('doc.editDetails')}
      subtitle={doc.number}
      onClose={onClose}
      onSubmit={() => save.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <Field label={t('doc.fTitle')} error={errors.title}>
        {(p) => <TextInput {...p} value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} />}
      </Field>
      <div className="form-grid">
        <Field label={t('doc.kind')} error={errors.kind}>
          {(p) => <Select {...p} options={DOC_KINDS.map((k) => ({ value: k, label: kindLabel(t, k) }))} value={kind} onChange={(e) => setKind(e.target.value as DocumentKind)} />}
        </Field>
        <Field label={t('doc.owner')} error={errors.ownerId}>
          {(p) => <Select {...p} options={owners.map((u) => ({ value: u.id, label: u.name }))} value={ownerId} onChange={(e) => setOwnerId(e.target.value)} />}
        </Field>
        <Field label={t('doc.reviewMonths')} error={errors.reviewMonths} hint={t('doc.reviewMonthsHint')}>
          {(p) => <TextInput {...p} type="number" inputMode="numeric" min={1} max={120} value={months} onChange={(e) => setMonths(e.target.value)} />}
        </Field>
      </div>
      {doc.siteId ? (
        <fieldset className="doc-sites">
          <legend className="field__label">{t('doc.alsoUsedAt')}</legend>
          {sites
            .filter((s) => s.id !== doc.siteId)
            .map((s) => (
              <Check key={s.id} label={`${s.code} · ${s.name}`} checked={usedAt.includes(s.id)} onChange={(v) => setUsedAt((x) => (v ? [...x, s.id] : x.filter((y) => y !== s.id)))} />
            ))}
        </fieldset>
      ) : (
        <p className="caption">{t('doc.groupSitesHint')}</p>
      )}
      <Check label={t('doc.shareWithSupplier')} hint={t('doc.shareHint')} checked={share} onChange={setShare} />
    </Modal>
  );
}

interface FileRow {
  key: string;
  language: DocumentLanguage;
  file?: File;
  existing?: DocumentFile;
}

/**
 * Upload new version (mockup screen 3): files with their language (one English master file is
 * required), revision, effective date, kind of change and change note. "Save as draft" keeps it as a
 * draft; "Send for approval" submits it. Links belong to the document and are kept.
 */
export function UploadVersionDialog({ doc, draft, onClose, onDone }: { doc: InstructionDocument; draft: DocumentRevision | null; onClose: () => void; onDone: (d: InstructionDocument) => void }) {
  const api = useApi();
  const t = useT();
  const { language } = useI18n();
  const toast = useToast();
  const client = useQueryClient();
  const branding = useQuery({ queryKey: qk.branding, queryFn: () => api.getBranding(), staleTime: 5 * 60_000 });
  const { errors, setErrors, onError } = useFormErrors();
  const input = useRef<HTMLInputElement>(null);
  const current = doc.revisions.find((r) => r.id === doc.currentRevisionId) ?? null;
  const latest = doc.revisions[0] ?? null;
  const [revisionId, setRevisionId] = useState<Id | null>(draft?.id ?? null);
  const [rows, setRows] = useState<FileRow[]>(() => (draft?.files ?? []).map((f) => ({ key: f.id, language: f.language, existing: f })));
  const [removed, setRemoved] = useState<Id[]>([]);
  const [label, setLabel] = useState(draft?.revision ?? nextLetter(latest?.revision));
  const [mode, setMode] = useState<'approval' | 'date'>(draft?.plannedEffective ? 'date' : 'approval');
  const [date, setDate] = useState(draft?.plannedEffective ?? '');
  const [change, setChange] = useState<RevisionChangeKind>(draft?.changeKind ?? 'Content');
  const [note, setNote] = useState(draft?.changeNote ?? '');
  const [dragging, setDragging] = useState(false);
  const maxMb = branding.data?.maxUploadMb ?? 15;

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    setRows((prev) => {
      const next = [...prev];
      for (const file of [...list]) {
        const used = new Set(next.map((r) => r.language));
        const lang: DocumentLanguage = !used.has('en') ? 'en' : !used.has(language as DocumentLanguage) ? (language as DocumentLanguage) : (LANGS.find((l) => !used.has(l)) ?? 'en');
        next.push({ key: `${file.name}-${file.size}-${Math.random()}`, language: lang, file });
      }
      return next;
    });
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    addFiles(e.dataTransfer.files);
  };
  const removeRow = (row: FileRow) => {
    setRows((x) => x.filter((r) => r !== row));
    if (row.existing) setRemoved((x) => [...x, row.existing!.id]);
  };

  const save = useMutation({
    mutationFn: async (send: boolean) => {
      setErrors({});
      const local: Record<string, string> = {};
      const langs = rows.map((r) => r.language);
      if (!langs.includes('en')) local.file = t('doc.upload.needEnglish');
      if (new Set(langs).size !== langs.length) local.file = t('doc.upload.oneEach');
      if (mode === 'date' && !date) local.plannedEffective = t('doc.upload.chooseDate');
      if (send && note.trim().length < 3) local.changeNote = t('doc.upload.noteRequired');
      const tooBig = rows.find((r) => r.file && r.file.size > maxMb * 1024 * 1024);
      if (tooBig) local.file = t('doc.upload.tooLarge', { name: tooBig.file!.name, mb: maxMb });
      if (Object.keys(local).length) {
        setErrors(local);
        return null;
      }
      const body = { revision: label.trim() || null, changeKind: change, changeNote: note.trim(), plannedEffective: mode === 'date' ? date : null };
      let d: InstructionDocument;
      let rid = revisionId;
      if (rid) d = await api.updateDocumentRevision(doc.id, rid, body);
      else {
        d = await api.newDocumentRevision(doc.id, body);
        rid = d.pendingRevisionId;
        setRevisionId(rid);
      }
      if (!rid) throw new Error('The draft was not created.');
      for (const fileId of removed) d = await api.deleteDocumentFile(doc.id, rid, fileId);
      setRemoved([]);
      for (const row of rows.filter((r) => r.file)) {
        d = await api.uploadDocumentFile(doc.id, rid, row.file!, row.language);
        const uploaded = d.revisions.find((r) => r.id === rid)?.files.find((f) => f.language === row.language);
        setRows((x) => x.map((r) => (r === row ? { key: row.key, language: row.language, existing: uploaded } : r)));
      }
      // Language changes of files already uploaded: upload is per language, so a moved file is re-sent only when new.
      if (send) d = await api.submitDocumentRevision(doc.id, rid);
      return d;
    },
    onSuccess: (d, send) => {
      if (!d) return;
      void client.invalidateQueries({ queryKey: qk.documents() });
      void client.invalidateQueries({ queryKey: qk.approvalSummary });
      toast.show(send ? t('doc.upload.sent') : t('doc.upload.saved'));
      onDone(d);
      onClose();
    },
    onError: (e) => {
      onError(e);
      void client.invalidateQueries({ queryKey: qk.documents(doc.id) });
    },
  });

  const siteText = doc.siteCode === 'Group' ? t('doc.group') : doc.siteCode;
  const linksText = doc.links.length ? doc.links.map((l) => (l.target === 'Item' ? l.code : l.label)).join('; ') : t('doc.noLinks');
  return (
    <Modal
      wide
      title={draft ? t('doc.upload.editTitle', { rev: draft.revision }) : t('doc.upload.title')}
      subtitle={`${doc.number} · ${doc.title}${current ? ` · ${t('doc.upload.current', { rev: current.revision })}` : ''}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="secondary" loading={save.isPending && save.variables === false} disabled={save.isPending} onClick={() => save.mutate(false)}>
            {t('doc.upload.saveDraft')}
          </Button>
          <Button icon="send" loading={save.isPending && save.variables === true} disabled={save.isPending} onClick={() => save.mutate(true)}>
            {t('doc.upload.send')}
          </Button>
        </>
      }
    >
      <label
        className={`doc-drop${dragging ? ' doc-drop--over' : ''}`}
        onDragOver={(e) => (e.preventDefault(), setDragging(true))}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <Icon name="upload" size={22} />
        <span>
          <strong>{t('doc.upload.drop')}</strong>
          <span className="caption">{t('doc.upload.types', { mb: maxMb })}</span>
        </span>
        <input ref={input} type="file" multiple accept={ACCEPT} className="sr-only" onChange={(e) => (addFiles(e.target.files), (e.target.value = ''))} />
      </label>
      {errors.file ? <p className="field__error" role="alert">{errors.file}</p> : null}
      {errors.language ? <p className="field__error" role="alert">{errors.language}</p> : null}
      {rows.length ? (
        <ul className="doc-upload-files">
          {rows.map((row) => {
            const name = row.file?.name ?? row.existing?.fileName ?? '';
            const ext = name.split('.').pop()?.toLowerCase();
            const type = row.existing?.fileType ?? (ext === 'jpeg' ? 'jpg' : (ext as DocumentFile['fileType'] | undefined)) ?? null;
            return (
              <li key={row.key} className="doc-upload-file">
                <FileBadge type={type} />
                <span className="doc-upload-file__name">
                  <strong>{name}</strong>
                  <span className="caption">
                    {fileSize(row.file?.size ?? row.existing?.size ?? 0)}
                    {row.existing ? ` · ${t('doc.upload.uploaded')}` : ''}
                  </span>
                </span>
                <Select
                  aria-label={t('common.language')}
                  options={LANGS.map((l) => ({ value: l, label: LANGUAGE_LABEL[l]! }))}
                  value={row.language}
                  disabled={!!row.existing}
                  onChange={(e) => setRows((x) => x.map((r) => (r === row ? { ...r, language: e.target.value as DocumentLanguage } : r)))}
                />
                <Button variant="ghost" size="sm" iconOnly icon="trash" aria-label={t('doc.upload.remove', { name })} onClick={() => removeRow(row)} />
              </li>
            );
          })}
        </ul>
      ) : null}
      <p className="caption">{t('doc.upload.languagesHint')}</p>

      <div className="form-grid">
        <Field label={t('doc.upload.revision')} error={errors.revision} hint={latest && !draft ? t('doc.upload.revisionHint', { rev: latest.revision }) : undefined}>
          {(p) => <TextInput {...p} value={label} maxLength={16} onChange={(e) => setLabel(e.target.value)} />}
        </Field>
        <div>
          <Field label={t('doc.effective')} error={errors.plannedEffective}>
            {(p) => (
              <Select
                {...p}
                options={[
                  { value: 'approval', label: t('doc.upload.whenApproved') },
                  { value: 'date', label: t('doc.upload.onDate') },
                ]}
                value={mode}
                onChange={(e) => setMode(e.target.value as 'approval' | 'date')}
              />
            )}
          </Field>
          {mode === 'date' ? <input type="date" aria-label={t('doc.upload.date')} className="input doc-date" min={utcToday()} value={date} onChange={(e) => setDate(e.target.value)} /> : null}
        </div>
      </div>

      <fieldset className="doc-change">
        <legend className="field__label">{t('doc.upload.whatKind')}</legend>
        <div className="doc-change__options">
          {(['Content', 'Correction'] as const).map((k) => (
            <label key={k} className={`doc-option${change === k ? ' doc-option--on' : ''}`}>
              <input type="radio" name="change-kind" checked={change === k} onChange={() => setChange(k)} />
              <span>
                <strong>{t(`doc.change.${k}` as MessageKey)}</strong>
                <span className="caption">{t(`doc.change.${k}.hint` as MessageKey)}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <Field label={t('doc.changeNote')} error={errors.changeNote} hint={t('doc.upload.noteHint')}>
        {(p) => <Textarea {...p} rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />}
      </Field>

      <div className="doc-upload-info">
        <p>
          <strong>{t('doc.approvers')}</strong> · {t('doc.upload.approversRule', { site: siteText })}
        </p>
        <p>
          <strong>{t('doc.upload.linksKept')}</strong> · {linksText}
          {doc.checklistLinks.length ? ` · ${t('doc.upload.checkPages', { n: doc.checklistLinks.length })}` : ''}
        </p>
      </div>
    </Modal>
  );
}

/** Approve (comment optional) or send back (comment required). */
export function DecisionDialog({ doc, revision, mode, onClose, onDone }: { doc: InstructionDocument; revision: DocumentRevision; mode: 'approve' | 'return'; onClose: () => void; onDone: (d: InstructionDocument) => void }) {
  const api = useApi();
  const t = useT();
  const { errors, onError } = useFormErrors();
  const [comment, setComment] = useState('');
  const act = useMutation({
    mutationFn: () => (mode === 'approve' ? api.approveDocumentRevision(doc.id, revision.id, comment.trim() || null) : api.returnDocumentRevision(doc.id, revision.id, comment.trim())),
    onSuccess: (d) => (onDone(d), onClose()),
    onError,
  });
  const later = revision.plannedEffective && revision.plannedEffective > utcToday();
  return (
    <Modal
      title={mode === 'approve' ? t('doc.approveRev', { rev: revision.revision }) : t('doc.sendBack')}
      subtitle={`${doc.number} · ${doc.title}`}
      onClose={onClose}
      onSubmit={() => act.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" loading={act.isPending}>
            {mode === 'approve' ? t('doc.approveRev', { rev: revision.revision }) : t('doc.sendBack')}
          </Button>
        </>
      }
    >
      <div className="doc-note">
        <strong>{t('doc.changeNote')}</strong>
        <p>{revision.changeNote || '–'}</p>
      </div>
      {mode === 'approve' ? <p className="secondary">{later ? t('doc.approveLater', { date: revision.plannedEffective! }) : revision.changeKind === 'Content' && doc.requiresRead ? t('doc.approveNowRead') : t('doc.approveNow')}</p> : null}
      <Field label={t('doc.comment')} optional={mode === 'approve'} error={errors.comment}>
        {(p) => <Textarea {...p} rows={3} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} />}
      </Field>
    </Modal>
  );
}

/** Retire: inspectors no longer see it; every revision is kept. */
export function RetireDialog({ doc, onClose, onDone, onConflict }: { doc: InstructionDocument; onClose: () => void; onDone: (d: InstructionDocument) => void; onConflict: () => void }) {
  const api = useApi();
  const t = useT();
  const { errors, onError } = useFormErrors(onConflict);
  const [reason, setReason] = useState('');
  const act = useMutation({ mutationFn: () => api.retireDocument(doc.id, { version: doc.version, reason: reason.trim() }), onSuccess: (d) => (onDone(d), onClose()), onError });
  return (
    <Modal
      title={t('doc.retire')}
      subtitle={`${doc.number} · ${doc.title}`}
      onClose={onClose}
      onSubmit={() => act.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" loading={act.isPending}>
            {t('doc.retire')}
          </Button>
        </>
      }
    >
      <p className="secondary">{t('doc.retireHint')}</p>
      <Field label={t('doc.reason')} optional error={errors.reason}>
        {(p) => <Textarea {...p} rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />}
      </Field>
    </Modal>
  );
}

/** Link the document to a product type, inspection type or item (inspection types for product types and items). */
export function LinkDialog({ doc, onClose, onDone }: { doc: InstructionDocument; onClose: () => void; onDone: (d: InstructionDocument) => void }) {
  const api = useApi();
  const t = useT();
  const text = useText();
  const { productTypes, inspectionTypes } = useLookups();
  const { errors, onError } = useFormErrors();
  const [target, setTarget] = useState<DocumentTarget>('ProductType');
  const [targetId, setTargetId] = useState('');
  const [types, setTypes] = useState<Id[]>([]);
  const items = useQuery({ queryKey: qk.admin('items', 'doc-link'), queryFn: () => api.getItems({ pageSize: 500 }), enabled: target === 'Item' });
  const options =
    target === 'ProductType'
      ? productTypes.map((p) => ({ value: p.id, label: text(p.name), hint: p.code }))
      : target === 'InspectionType'
        ? inspectionTypes.map((x) => ({ value: x.id, label: text(x.name) }))
        : (items.data?.items ?? []).map((i) => ({ value: i.id, label: `${i.number} ${i.name}` }));
  const act = useMutation({ mutationFn: () => api.linkDocument(doc.id, { target, targetId, inspectionTypeIds: target === 'InspectionType' ? [] : types }), onSuccess: (d) => (onDone(d), setTargetId(''), setTypes([])), onError });
  const unlink = useMutation({ mutationFn: (linkId: Id) => api.unlinkDocument(doc.id, linkId), onSuccess: onDone, onError });
  return (
    <Modal
      wide
      title={t('doc.editLinks')}
      subtitle={`${doc.number} · ${doc.title}`}
      onClose={onClose}
      onSubmit={() => act.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.close')}
          </Button>
          <Button type="submit" icon="link" loading={act.isPending} disabled={!targetId}>
            {t('doc.addLink')}
          </Button>
        </>
      }
    >
      {doc.links.length ? (
        <ul className="doc-link-list">
          {doc.links.map((l) => (
            <li key={l.id}>
              <span>
                <span className="caption">{t(`doc.target.${l.target}` as MessageKey)}</span> <strong>{l.target === 'Item' ? `${l.code} ${l.label}` : l.label}</strong>
                {l.hidden ? <span className="caption"> · {t('doc.hiddenOnItem')}</span> : null}
                {l.target !== 'InspectionType' ? (
                  <span className="caption"> · {l.inspectionTypeIds.length ? l.inspectionTypeIds.map((x) => text(inspectionTypes.find((y) => y.id === x)?.name) || '?').join(', ') : t('doc.allTypes')}</span>
                ) : null}
              </span>
              <Button variant="ghost" size="sm" loading={unlink.isPending && unlink.variables === l.id} onClick={() => unlink.mutate(l.id)}>
                {t('doc.unlink')}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">{t('doc.noLinks')}</p>
      )}
      <div className="form-grid">
        <Field label={t('doc.linkTo')} error={errors.target}>
          {(p) => (
            <Select
              {...p}
              options={(['ProductType', 'InspectionType', 'Item'] as const).map((x) => ({ value: x, label: t(`doc.target.${x}` as MessageKey) }))}
              value={target}
              onChange={(e) => (setTarget(e.target.value as DocumentTarget), setTargetId(''))}
            />
          )}
        </Field>
        <Field label={t(`doc.target.${target}` as MessageKey)} error={errors.targetId}>
          {() => <SearchSelect label={t(`doc.target.${target}` as MessageKey)} allLabel={t('doc.choose')} options={options} value={targetId} onChange={setTargetId} />}
        </Field>
      </div>
      {target !== 'InspectionType' ? (
        <fieldset className="doc-sites">
          <legend className="field__label">{t('doc.forTypes')}</legend>
          {inspectionTypes.map((x) => (
            <Check key={x.id} label={text(x.name)} checked={types.includes(x.id)} onChange={(v) => setTypes((s) => (v ? [...s, x.id] : s.filter((y) => y !== x.id)))} />
          ))}
          <p className="caption">{t('doc.forTypesHint')}</p>
        </fieldset>
      ) : null}
    </Modal>
  );
}
