import { useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { AttachmentKind, Complaint, ComplaintAttachment } from '../../api/types';
import { qk, useApi } from '../../app/context';
import { Button, Icon, Modal, useToast, type IconName } from '../../components';
import { useT, type MessageKey } from '../../i18n';
import { formatDateTime } from '../../lib/dates';
import { formatFileSize } from '../../lib/format';
import { compressImage } from '../../lib/images';

/** What the file picker offers (the server checks the content again). */
const ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,.gif,.heic,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.eml,.msg,.txt,.csv';

const KIND_ICON: Record<AttachmentKind, IconName> = {
  image: 'image',
  pdf: 'doc',
  word: 'doc',
  excel: 'columns',
  powerpoint: 'chart',
  email: 'send',
  text: 'list',
};

/** A camera photo is made smaller before it is sent; other files go as they are. */
async function prepare(file: File): Promise<{ blob: Blob; name: string }> {
  if (file.type !== 'image/jpeg') return { blob: file, name: file.name };
  return { blob: await compressImage(file), name: file.name };
}

/**
 * Round 3, batch B: the files of a complaint (photos, PDFs, Office documents, e-mails, text).
 * Several files at once, or a photo from the camera. Images show as thumbnails with a viewer,
 * PDFs open in a new tab, every file can be downloaded. Removing follows the edit rule.
 */
export function ComplaintFiles({ complaint: c, onDone }: { complaint: Complaint; onDone: (next: Complaint) => void }) {
  const api = useApi();
  const t = useT();
  const toast = useToast();
  const files = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState<ComplaintAttachment | null>(null);
  const branding = useQuery({ queryKey: qk.branding, queryFn: () => api.getBranding(), staleTime: 5 * 60_000, retry: false });
  const maxMb = branding.data?.maxUploadMb ?? 15;
  const upload = useMutation({
    mutationFn: async (picked: File[]) => {
      let last: Complaint | null = null;
      for (const file of picked) {
        const { blob, name } = await prepare(file);
        if (blob.size > maxMb * 1024 * 1024) {
          toast.error(undefined, t('complaint.fileTooLarge', { name, mb: maxMb }));
          continue;
        }
        try {
          last = await api.addComplaintAttachment(c.id, blob, name);
          onDone(last);
        } catch (e) {
          toast.error(e);
        }
      }
      return last;
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteComplaintAttachment(c.id, id),
    onSuccess: (next) => (setOpen(null), onDone(next)),
    onError: (e) => toast.error(e),
  });
  const pick = (input: HTMLInputElement) => {
    const picked = Array.from(input.files ?? []);
    input.value = '';
    if (picked.length > 0) upload.mutate(picked);
  };
  const url = (a: ComplaintAttachment, download = false) => api.complaintAttachmentUrl(c.id, a.id, download);
  const who = (a: ComplaintAttachment) => t('inspect.uploadedBy', { time: formatDateTime(a.uploadedAt), name: a.uploadedByName });

  return (
    <div className="complaint-files">
      {c.attachments.length === 0 ? <p className="muted">{t('complaint.noFiles')}</p> : null}
      {c.attachments.length > 0 ? (
        <ul className="complaint-files__list">
          {c.attachments.map((a) => {
            const image = a.kind === 'image' && a.previewable;
            return (
              <li key={a.id} className="complaint-file">
                {image ? (
                  <button type="button" className="photo-strip__thumb" onClick={() => setOpen(a)} aria-label={t('complaint.viewFile', { name: a.fileName })}>
                    <img src={url(a)} alt="" loading="lazy" />
                  </button>
                ) : (
                  <span className="complaint-file__icon" aria-hidden>
                    <Icon name={KIND_ICON[a.kind]} />
                  </span>
                )}
                <span className="complaint-file__body">
                  {image ? (
                    <button type="button" className="link-button complaint-file__name" onClick={() => setOpen(a)}>
                      {a.fileName}
                    </button>
                  ) : a.previewable ? (
                    <a className="complaint-file__name" href={url(a)} target="_blank" rel="noopener noreferrer">
                      {a.fileName}
                    </a>
                  ) : (
                    <span className="complaint-file__name">{a.fileName}</span>
                  )}
                  <span className="caption">
                    {t(`complaint.fileKind.${a.kind}` as MessageKey)} · {formatFileSize(a.size)} · {who(a)}
                  </span>
                  {a.caption ? <span className="complaint-file__caption">{a.caption}</span> : null}
                </span>
                <span className="complaint-file__actions">
                  <a className="btn btn--ghost btn--sm btn--icon" href={url(a, true)} download={a.fileName} aria-label={t('complaint.downloadFile', { name: a.fileName })}>
                    <Icon name="download" size={15} stroke={2.2} />
                  </a>
                  {c.can.canDeleteAttachments ? (
                    <Button size="sm" variant="ghost" icon="trash" iconOnly aria-label={t('complaint.removeFile', { name: a.fileName })} loading={remove.isPending && remove.variables === a.id} onClick={() => remove.mutate(a.id)} />
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      {c.can.canLink ? (
        <div className="complaint-files__add">
          <Button variant="secondary" size="sm" icon="upload" loading={upload.isPending} onClick={() => files.current?.click()}>
            {upload.isPending ? t('complaint.uploadingFiles') : t('complaint.addFiles')}
          </Button>
          <Button variant="secondary" size="sm" icon="camera" disabled={upload.isPending} onClick={() => camera.current?.click()}>
            {t('inspect.addPhoto')}
          </Button>
          <span className="caption">{t('complaint.filesHint', { mb: maxMb })}</span>
          <input ref={files} type="file" multiple accept={ACCEPT} hidden data-testid="complaint-file-input" onChange={(e) => pick(e.target)} />
          <input ref={camera} type="file" accept="image/*" capture="environment" hidden data-testid="complaint-photo-input" onChange={(e) => pick(e.target)} />
        </div>
      ) : null}
      {open ? (
        <Modal
          wide
          title={open.fileName}
          subtitle={who(open)}
          onClose={() => setOpen(null)}
          footer={
            <>
              {c.can.canDeleteAttachments ? (
                <Button variant="danger" icon="trash" loading={remove.isPending} onClick={() => remove.mutate(open.id)}>
                  {t('complaint.removeFileShort')}
                </Button>
              ) : null}
              <a className="btn btn--secondary" href={url(open, true)} download={open.fileName}>
                <Icon name="download" size={16} stroke={2.2} />
                {t('complaint.download')}
              </a>
            </>
          }
        >
          <img className="photo-viewer__img" src={url(open)} alt={open.caption ?? open.fileName} />
          {open.caption ? <p>{open.caption}</p> : null}
        </Modal>
      ) : null}
    </div>
  );
}
