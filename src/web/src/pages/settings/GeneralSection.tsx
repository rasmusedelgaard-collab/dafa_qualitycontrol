// Admin: Settings › General (Release 4, B2 and B11): the logo (light and dark), the largest upload,
// and who gets the system notifications. English, like the other admin screens.
import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { GeneralSettings, Id, LogoInfo, LogoVariant, NotificationAdminSettings } from '../../api/types';
import { qk, useApi, useLookups } from '../../app/context';
import { Button, Card, CardTitle, ErrorState, Field, NumberInput, Select, SkeletonRows, useToast } from '../../components';
import { formatDateTime } from '../../lib/dates';
import { fieldErrors } from '../../lib/errors';

const ACCEPT = 'image/png,image/jpeg,image/svg+xml,.svg';

/**
 * A PNG copy of an SVG logo for the PDF report (the PDF library cannot draw SVG). The browser
 * draws the SVG as an image (no scripts run in an <img>), 600 px wide at most.
 */
async function rasteriseSvg(file: Blob): Promise<Blob | null> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('The SVG could not be drawn.'));
      img.src = url;
    });
    const w = img.naturalWidth || 600;
    const h = img.naturalHeight || 200;
    const scale = Math.min(4, 600 / w, 300 / h);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const g = canvas.getContext('2d');
    if (!g) return null;
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

const kb = (n: number) => (n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const typeLabel = (contentType: string) => (contentType === 'image/svg+xml' ? 'SVG' : contentType === 'image/png' ? 'PNG' : 'JPEG');

export function GeneralSection() {
  const api = useApi();
  const settings = useQuery({ queryKey: qk.admin('general'), queryFn: () => api.getGeneralSettings() });
  if (settings.isLoading) {
    return (
      <Card pad>
        <SkeletonRows rows={4} label="Loading the general settings" />
      </Card>
    );
  }
  if (settings.isError || !settings.data) {
    return (
      <Card pad>
        <ErrorState onRetry={() => void settings.refetch()} />
      </Card>
    );
  }
  return (
    <>
      <LogoCard settings={settings.data} />
      <UploadLimitCard key={`upload-${settings.data.maxUploadMb}`} settings={settings.data} />
      <NotificationsCard key={JSON.stringify(settings.data.notifications)} value={settings.data.notifications} />
    </>
  );
}

function useSettingsMutation<T>(fn: (value: T) => Promise<GeneralSettings>, message: string) {
  const client = useQueryClient();
  const toast = useToast();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const mutation = useMutation({
    mutationFn: fn,
    onSuccess: async (saved) => {
      setErrors({});
      client.setQueryData(qk.admin('general'), saved);
      await client.invalidateQueries({ queryKey: qk.branding });
      toast.show(message);
    },
    onError: (e) => {
      const fields = fieldErrors(e);
      setErrors(fields);
      // Field errors show at the field; an upload error is shown as a toast too, so it is not missed.
      if (Object.keys(fields).length === 0 || fields.file || fields.raster) toast.error(e);
    },
  });
  return { mutation, errors };
}

// ----- Logo -----

function LogoCard({ settings }: { settings: GeneralSettings }) {
  return (
    <Card pad>
      <CardTitle>Logo</CardTitle>
      <p className="muted settings-intro">
        Shown in the app's header and on the PDF inspection reports. Upload a PNG (transparent background works best), an SVG or a JPEG, at most {settings.maxUploadMb} MB. An SVG is cleaned on the server (scripts and links to other
        files are removed); your browser makes a PNG copy of it for the PDF. The dark-mode logo is optional: without it, dark mode uses the normal logo.
      </p>
      <div className="logo-grid">
        <LogoSlot variant="light" title="Normal logo" info={settings.logo} fallback={null} />
        <LogoSlot variant="dark" title="Dark-mode logo" info={settings.darkLogo} fallback={settings.logo} />
      </div>
    </Card>
  );
}

function LogoSlot({ variant, title, info, fallback }: { variant: LogoVariant; title: string; info: LogoInfo | null; fallback: LogoInfo | null }) {
  const api = useApi();
  const input = useRef<HTMLInputElement>(null);
  const shown = info ?? fallback;
  const src = shown ? api.logoUrl(info ? variant : 'light', shown.uploadedAt) : '';
  const upload = useSettingsMutation(async (file: File) => {
    const svg = file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg');
    return api.uploadLogo(variant, file, svg ? await rasteriseSvg(file) : null);
  }, `${title} uploaded.`);
  const remove = useSettingsMutation(() => api.deleteLogo(variant), `${title} removed.`);
  const error = upload.errors.file ?? upload.errors.raster;
  return (
    <section className="logo-slot" aria-label={title}>
      <h3 className="h3">{title}</h3>
      <div className={`logo-preview logo-preview--${variant}`}>
        {src ? <img src={src} alt={`${title} preview`} /> : <span className="caption">No logo yet: the app shows its name.</span>}
      </div>
      <p className="caption">
        {info
          ? `${typeLabel(info.contentType)}, ${kb(info.size)}, uploaded ${formatDateTime(info.uploadedAt)}${info.contentType === 'image/svg+xml' && !info.hasReportImage ? '. No PNG copy for the PDF: upload it again from a recent browser.' : ''}`
          : fallback
            ? 'Not set: dark mode uses the normal logo (shown here on a dark background).'
            : 'Not set.'}
      </p>
      {error ? (
        <p className="field__error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="settings-actions">
        <input
          ref={input}
          type="file"
          accept={ACCEPT}
          className="sr-only"
          aria-label={`Choose ${title.toLowerCase()} file`}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) upload.mutation.mutate(file);
          }}
        />
        <Button variant="secondary" size="md" icon="upload" loading={upload.mutation.isPending} onClick={() => input.current?.click()}>
          {info ? 'Replace' : 'Upload'}
        </Button>
        {info ? (
          <Button variant="ghost" size="md" icon="trash" loading={remove.mutation.isPending} onClick={() => remove.mutation.mutate(undefined)}>
            Remove
          </Button>
        ) : null}
      </div>
    </section>
  );
}

// ----- Upload size -----

function UploadLimitCard({ settings }: { settings: GeneralSettings }) {
  const api = useApi();
  const [value, setValue] = useState(String(settings.maxUploadMb));
  const { mutation, errors } = useSettingsMutation((mb: number) => api.saveGeneralSettings({ maxUploadMb: mb }), 'Upload limit saved.');
  return (
    <Card pad>
      <CardTitle>Largest upload</CardTitle>
      <p className="muted settings-intro">
        The largest photo or logo file users can upload. The server refuses bigger files and says what the limit is. It can be at most {settings.maxUploadCeilingMb} MB (the server's own limit). Photos are shrunk on the phone before
        upload, so 15 MB is plenty.
      </p>
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          mutation.mutate(Number(value));
        }}
      >
        <Field label="Largest upload (MB)" error={errors.maxUploadMb} hint={`Between 1 and ${settings.maxUploadCeilingMb}.`}>
          {(p) => <NumberInput {...p} decimals={0} value={value} onValueChange={setValue} />}
        </Field>
        <div>
          <Button type="submit" loading={mutation.isPending}>
            Save
          </Button>
        </div>
      </form>
    </Card>
  );
}

// ----- System notifications -----

function NotificationsCard({ value }: { value: NotificationAdminSettings }) {
  const api = useApi();
  const [draft, setDraft] = useState<NotificationAdminSettings>(value);
  const { mutation, errors } = useSettingsMutation((v: NotificationAdminSettings) => api.saveNotificationSettings(v), 'Notification settings saved.');
  const set = (patch: Partial<NotificationAdminSettings>) => setDraft((d) => ({ ...d, ...patch }));
  return (
    <Card pad>
      <CardTitle>System notifications</CardTitle>
      <p className="muted settings-intro">
        Who hears about events that are not their own work. Each person can still switch the in-app and e-mail notice off for themselves under My settings. Extra recipients also see the type on their own settings page.
      </p>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          mutation.mutate(draft);
        }}
      >
        <fieldset className="notify-group">
          <legend className="h3">Failed inspection results</legend>
          <label className="check">
            <input type="checkbox" checked={draft.failedToSiteManagers} onChange={(e) => set({ failedToSiteManagers: e.target.checked })} />
            The QC managers of the inspection's site
          </label>
          <Recipients label="Also send failed results to" ids={draft.failedExtraUserIds} error={errors.failedExtraUserIds} onChange={(ids) => set({ failedExtraUserIds: ids })} />
        </fieldset>
        <fieldset className="notify-group">
          <legend className="h3">Overdue CAPAs (escalation)</legend>
          <p className="caption">The CAPA's owner is always told.</p>
          <label className="check">
            <input type="checkbox" checked={draft.overdueToSiteManagers} onChange={(e) => set({ overdueToSiteManagers: e.target.checked })} />
            The QC managers of the CAPA's site
          </label>
          <Recipients label="Also escalate overdue CAPAs to" ids={draft.overdueExtraUserIds} error={errors.overdueExtraUserIds} onChange={(ids) => set({ overdueExtraUserIds: ids })} />
        </fieldset>
        <div>
          <Button type="submit" loading={mutation.isPending}>
            Save notification settings
          </Button>
        </div>
      </form>
    </Card>
  );
}

function Recipients({ label, ids, error, onChange }: { label: string; ids: Id[]; error?: string; onChange: (ids: Id[]) => void }) {
  const { users } = useLookups();
  const chosen = ids.map((id) => users.find((u) => u.id === id)).filter((u): u is (typeof users)[number] => !!u);
  const options = users.filter((u) => !ids.includes(u.id)).map((u) => ({ value: u.id, label: u.name }));
  return (
    <div className="recipients">
      <Field label={label} optional error={error}>
        {(p) => <Select {...p} placeholder="Add a person…" options={options} value="" onChange={(e) => e.target.value && onChange([...ids, e.target.value])} />}
      </Field>
      {chosen.length > 0 ? (
        <ul className="recipient-chips" aria-label={label}>
          {chosen.map((u) => (
            <li key={u.id}>
              <span>{u.name}</span>
              <button type="button" className="recipient-chips__remove" aria-label={`Remove ${u.name}`} onClick={() => onChange(ids.filter((x) => x !== u.id))}>
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
