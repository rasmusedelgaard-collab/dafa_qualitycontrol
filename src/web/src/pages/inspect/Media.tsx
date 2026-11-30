import { useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ApiError } from '../../api/api';
import type { Inspection, Photo } from '../../api/types';
import { qk, useApi, useMe } from '../../app/context';
import { Button, Icon, Modal, PhotoAnnotator, SignaturePad, useToast } from '../../components';
import { useT } from '../../i18n';
import { formatDateTime } from '../../lib/dates';
import { compressImage, takenAt } from '../../lib/images';

type Put = (next: Inspection) => void;

/** The photo is bigger than the upload limit of Settings › General (checked before sending). */
class PhotoTooLarge extends Error {}

/** The limit named in the server's "too large (at most N MB)" answer, so it can be said in the user's language. */
function tooLargeMb(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.status !== 400) return null;
  const m = /too large \(at most (\d+) MB\)/.exec(error.message);
  return m ? Number(m[1]) : null;
}

/** Thumbnails of the photos of one item (or of the inspection), with "Add photo" when editable. */
export function PhotoStrip({ inspection, photos, itemId, defectId = null, editable, onChange, prominent }: { inspection: Inspection; photos: Photo[]; itemId: string | null; defectId?: string | null; editable: boolean; onChange: Put; prominent?: boolean }) {
  const api = useApi();
  const t = useT();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState<Photo | null>(null);
  const branding = useQuery({ queryKey: qk.branding, queryFn: () => api.getBranding(), staleTime: 5 * 60_000, retry: false });
  const maxMb = branding.data?.maxUploadMb ?? 15;
  const upload = useMutation({
    mutationFn: async (file: File) => {
      const photo = await compressImage(file);
      if (photo.size > maxMb * 1024 * 1024) throw new PhotoTooLarge();
      return api.addPhoto(inspection.id, photo, { itemId, defectId, deviceTakenAt: takenAt(file) });
    },
    onSuccess: onChange,
    onError: (e) => {
      const mb = e instanceof PhotoTooLarge ? maxMb : tooLargeMb(e);
      if (mb !== null) toast.error(undefined, t('inspect.photoTooLarge', { mb }));
      else toast.error(e);
    },
  });

  if (!editable && photos.length === 0) return null;
  return (
    <div className="photo-strip">
      {photos.map((p) => (
        <button key={p.id} type="button" className="photo-strip__thumb" onClick={() => setOpen(p)} aria-label={`${t('inspect.photo')} ${formatDateTime(p.deviceTakenAt ?? p.uploadedAt)}`}>
          <img src={api.photoUrl(inspection.id, p.id, p.annotated)} alt="" loading="lazy" />
          {p.annotated ? (
            <span className="photo-strip__badge" aria-hidden="true">
              <Icon name="pen" size={12} />
            </span>
          ) : null}
        </button>
      ))}
      {editable ? (
        <>
          <Button variant={prominent ? 'secondary' : 'ghost'} size="sm" icon="camera" loading={upload.isPending} onClick={() => input.current?.click()}>
            {upload.isPending ? t('inspect.uploading') : t('inspect.addPhoto')}
          </Button>
          <input
            ref={input}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            data-testid={`photo-input-${defectId ? 'defect' : (itemId ?? 'general')}`}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) upload.mutate(file);
            }}
          />
        </>
      ) : null}
      {open ? <PhotoViewer inspection={inspection} photo={open} editable={editable} onChange={(x) => (onChange(x), setOpen(null))} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

function PhotoViewer({ inspection, photo, editable, onChange, onClose }: { inspection: Inspection; photo: Photo; editable: boolean; onChange: Put; onClose: () => void }) {
  const api = useApi();
  const t = useT();
  const toast = useToast();
  const [drawing, setDrawing] = useState(false);
  const remove = useMutation({ mutationFn: () => api.deletePhoto(inspection.id, photo.id), onSuccess: onChange, onError: (e) => toast.error(e) });
  const annotate = useMutation({
    mutationFn: (v: { image: Blob | null; json: string | null }) => api.annotatePhoto(inspection.id, photo.id, v.image, v.json),
    onSuccess: onChange,
    onError: (e) => toast.error(e),
  });

  if (drawing) {
    return (
      <PhotoAnnotator
        src={api.photoUrl(inspection.id, photo.id)}
        initial={photo.annotationsJson}
        saving={annotate.isPending}
        labels={{ title: t('inspect.annotate'), pen: t('inspect.pen'), arrow: t('inspect.arrow'), circle: t('inspect.circle'), rect: t('inspect.rect'), text: t('inspect.textTool'), textLabel: t('inspect.textToolLabel'), textHint: t('inspect.textToolHint'), red: t('inspect.red'), yellow: t('inspect.yellow'), colour: t('inspect.colour'), undo: t('inspect.undo'), clear: t('inspect.clear'), save: t('common.save'), cancel: t('common.cancel') }}
        onSave={(image, json) => annotate.mutate({ image, json })}
        onClose={() => setDrawing(false)}
      />
    );
  }
  return (
    <Modal
      wide
      title={t('inspect.photo')}
      subtitle={
        <>
          {photo.deviceTakenAt ? `${t('inspect.takenAt', { time: formatDateTime(photo.deviceTakenAt) })} · ` : ''}
          {t('inspect.uploadedBy', { time: formatDateTime(photo.uploadedAt), name: photo.uploadedByName })}
        </>
      }
      onClose={onClose}
      footer={
        editable ? (
          <>
            <Button variant="danger" icon="trash" loading={remove.isPending} onClick={() => remove.mutate()}>
              {t('inspect.deletePhoto')}
            </Button>
            <Button icon="pen" onClick={() => setDrawing(true)}>
              {t('inspect.annotate')}
            </Button>
          </>
        ) : (
          <Button variant="secondary" onClick={onClose}>
            {t('common.close')}
          </Button>
        )
      }
    >
      <img className="photo-viewer__img" src={api.photoUrl(inspection.id, photo.id, photo.annotated)} alt={photo.caption ?? t('inspect.photo')} />
      {photo.caption ? <p>{photo.caption}</p> : null}
    </Modal>
  );
}

/** The signature of a Signature item: shows it, or lets the user sign. */
export function SignatureBlock({ inspection, itemId, editable, onChange }: { inspection: Inspection; itemId: string; editable: boolean; onChange: Put }) {
  const api = useApi();
  const me = useMe();
  const t = useT();
  const toast = useToast();
  const [signing, setSigning] = useState(false);
  const signature = inspection.signatures.find((s) => s.itemId === itemId);
  const sign = useMutation({
    mutationFn: (v: { dataUrl: string; name: string }) => api.addSignature(inspection.id, { itemId, name: v.name, imageDataUrl: v.dataUrl }),
    onSuccess: (x) => (onChange(x), setSigning(false)),
    onError: (e) => toast.error(e),
  });
  const remove = useMutation({ mutationFn: () => api.deleteSignature(inspection.id, signature!.id), onSuccess: onChange, onError: (e) => toast.error(e) });

  return (
    <div className="signature-block">
      {signature ? (
        <figure className="signature-block__sig">
          <img src={api.signatureUrl(inspection.id, signature.id)} alt={t('inspect.signedBy', { name: signature.name, time: formatDateTime(signature.signedAt) })} />
          <figcaption className="caption">{t('inspect.signedBy', { name: signature.name, time: formatDateTime(signature.signedAt) })}</figcaption>
        </figure>
      ) : null}
      {editable ? (
        <div className="signature-block__actions">
          <Button variant={signature ? 'ghost' : 'secondary'} size="sm" icon="pen" onClick={() => setSigning(true)}>
            {signature ? t('inspect.signAgain') : t('inspect.sign')}
          </Button>
          {signature ? (
            <Button variant="ghost" size="sm" icon="trash" loading={remove.isPending} onClick={() => remove.mutate()}>
              {t('inspect.removeSignature')}
            </Button>
          ) : null}
        </div>
      ) : null}
      {signing ? (
        <SignaturePad
          defaultName={me.name}
          saving={sign.isPending}
          labels={{ title: t('inspect.sign'), help: t('inspect.signHelp'), name: t('inspect.signName'), clear: t('inspect.clear'), save: t('common.save'), cancel: t('common.cancel') }}
          onSave={(dataUrl, name) => sign.mutate({ dataUrl, name })}
          onClose={() => setSigning(false)}
        />
      ) : null}
    </div>
  );
}
