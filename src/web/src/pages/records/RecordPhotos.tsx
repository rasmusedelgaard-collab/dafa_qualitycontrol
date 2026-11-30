import { useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ApiError } from '../../api/api';
import { qk, useApi } from '../../app/context';
import { Button, Modal, useToast } from '../../components';
import { useT } from '../../i18n';
import { formatDateTime } from '../../lib/dates';
import { compressImage } from '../../lib/images';

export interface RecordPhoto {
  id: string;
  caption?: string | null;
  uploadedAt: string;
  uploadedByName?: string;
}

class PhotoTooLarge extends Error {}

function tooLargeMb(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.status !== 400) return null;
  const m = /too large \(at most (\d+) MB\)/.exec(error.message);
  return m ? Number(m[1]) : null;
}

/**
 * Photos of a complaint or a self-inspection: thumbnails, a viewer, "Add photo" and "Delete" when
 * the record can be changed. The record's own endpoints do the upload and the delete.
 */
export function RecordPhotos<T>({ photos, url, editable, onAdd, onDelete, onDone, testId }: { photos: RecordPhoto[]; url: (photoId: string) => string; editable: boolean; onAdd: (file: Blob) => Promise<T>; onDelete: (photoId: string) => Promise<T>; onDone: (next: T) => void; testId?: string }) {
  const api = useApi();
  const t = useT();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState<RecordPhoto | null>(null);
  const branding = useQuery({ queryKey: qk.branding, queryFn: () => api.getBranding(), staleTime: 5 * 60_000, retry: false });
  const maxMb = branding.data?.maxUploadMb ?? 15;
  const upload = useMutation({
    mutationFn: async (file: File) => {
      const photo = await compressImage(file);
      if (photo.size > maxMb * 1024 * 1024) throw new PhotoTooLarge();
      return onAdd(photo);
    },
    onSuccess: onDone,
    onError: (e) => {
      const mb = e instanceof PhotoTooLarge ? maxMb : tooLargeMb(e);
      if (mb !== null) toast.error(undefined, t('inspect.photoTooLarge', { mb }));
      else toast.error(e);
    },
  });
  const remove = useMutation({ mutationFn: (id: string) => onDelete(id), onSuccess: (x) => (setOpen(null), onDone(x)), onError: (e) => toast.error(e) });

  if (!editable && photos.length === 0) return <p className="muted">{t('record.noPhotos')}</p>;
  return (
    <div className="photo-strip">
      {photos.map((p) => (
        <button key={p.id} type="button" className="photo-strip__thumb" onClick={() => setOpen(p)} aria-label={`${t('inspect.photo')} ${formatDateTime(p.uploadedAt)}`}>
          <img src={url(p.id)} alt="" loading="lazy" />
        </button>
      ))}
      {editable ? (
        <>
          <Button variant="secondary" size="sm" icon="camera" loading={upload.isPending} onClick={() => input.current?.click()}>
            {upload.isPending ? t('inspect.uploading') : t('inspect.addPhoto')}
          </Button>
          <input
            ref={input}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            data-testid={testId ?? 'record-photo-input'}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) upload.mutate(file);
            }}
          />
        </>
      ) : null}
      {open ? (
        <Modal
          wide
          title={t('inspect.photo')}
          subtitle={open.uploadedByName ? t('inspect.uploadedBy', { time: formatDateTime(open.uploadedAt), name: open.uploadedByName }) : formatDateTime(open.uploadedAt)}
          onClose={() => setOpen(null)}
          footer={
            editable ? (
              <Button variant="danger" icon="trash" loading={remove.isPending} onClick={() => remove.mutate(open.id)}>
                {t('inspect.deletePhoto')}
              </Button>
            ) : (
              <Button variant="secondary" onClick={() => setOpen(null)}>
                {t('common.close')}
              </Button>
            )
          }
        >
          <img className="photo-viewer__img" src={url(open.id)} alt={open.caption ?? t('inspect.photo')} />
          {open.caption ? <p>{open.caption}</p> : null}
        </Modal>
      ) : null}
    </div>
  );
}
