// Photos and signatures in the mock: files are kept as data URLs in memory (InspectionMediaService).
import type { Api } from '../api';
import type { Id, TemplateItem } from '../types';
import { canSeeSite, newId, nowIso, type MockUser } from './db';
import { isEditable, result, toDto, type MockInspection } from './inspections';
import { fail, invalid, type MockContext } from './mockApi';

type MediaApi = Pick<Api, 'addPhoto' | 'annotatePhoto' | 'deletePhoto' | 'addSignature' | 'deleteSignature'>;

/** The ceiling; the admin's setting (Settings › General) is at most this. */
export const MAX_PHOTO_BYTES = 25 * 1024 * 1024;

export function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsDataURL(blob);
  });
}

export const isImage = (b: Blob) => ['image/jpeg', 'image/png', 'image/webp'].includes(b.type);

export function mediaApi(ctx: MockContext): MediaApi {
  const { db } = ctx;
  const editable = (id: Id): { u: MockUser; i: MockInspection } => {
    const u = ctx.user();
    if (u.isExternal) fail(403, 'Forbidden', 'Inspections are internal.');
    const i = db.inspections.find((x) => x.id === id);
    if (!i || !canSeeSite(u, i.siteId)) return fail(404, 'Not found', 'The inspection was not found.');
    if (!isEditable(i, u)) fail(403, 'Forbidden', 'This inspection cannot be changed now.');
    return { u, i };
  };
  const itemOf = (i: MockInspection, itemId: string | null | undefined): TemplateItem | undefined => (itemId ? i.content.sections.flatMap((s) => s.items).find((x) => x.id === itemId) : undefined);

  /** Information (photo documentation) and Signature items are answered by having a photo or signature. */
  const sync = (i: MockInspection, itemId: string | null | undefined, u: MockUser) => {
    const item = itemOf(i, itemId);
    if (item && (item.type === 'Info' || item.type === 'Photo' || item.type === 'Signature')) {
      const has = item.type !== 'Signature' ? i.photos.some((p) => p.itemId === item.id) : i.signatures.some((s) => s.itemId === item.id);
      const answer = i.answers.find((a) => a.itemId === item.id);
      if (has) {
        if (answer) Object.assign(answer, { outcome: 'Pass', answeredAt: nowIso(), answeredById: u.id, answeredByName: u.name });
        else i.answers.push({ itemId: item.id, outcome: 'Pass', numberValue: null, textValue: null, choices: [], comment: null, answeredAt: nowIso(), answeredByName: u.name, answeredById: u.id });
      } else if (answer) {
        if (answer.comment) answer.outcome = 'None';
        else i.answers = i.answers.filter((a) => a !== answer);
      }
    }
    const r = result(i);
    if (r !== i.computedResult) {
      i.computedResult = r;
      i.version = newId();
    }
  };

  return {
    addPhoto: async (id, file, input) => {
      const { u, i } = editable(id);
      if (!isImage(file)) invalid('file', 'Upload a JPEG, PNG or WebP photo.');
      const maxMb = db.general.maxUploadMb;
      if (file.size > Math.min(MAX_PHOTO_BYTES, maxMb * 1024 * 1024)) invalid('file', `The photo is too large (at most ${maxMb} MB).`);
      if (input.itemId && !itemOf(i, input.itemId)) invalid('itemId', 'The checklist item was not found.');
      if (input.defectId && !i.defects.some((d) => d.id === input.defectId)) invalid('defectId', 'The defect was not found.');
      const dataUrl = await toDataUrl(file);
      i.photos.push({
        id: newId(),
        itemId: input.itemId ?? null,
        defectId: input.defectId ?? null,
        caption: input.caption?.trim() || null,
        annotated: false,
        annotationsJson: null,
        deviceTakenAt: input.deviceTakenAt ?? null,
        uploadedAt: nowIso(),
        uploadedByName: u.name,
        dataUrl,
      });
      sync(i, input.itemId, u);
      return toDto(db, i, u);
    },
    annotatePhoto: async (id, photoId, file, annotationsJson) => {
      const { u, i } = editable(id);
      const photo = i.photos.find((p) => p.id === photoId) ?? fail(404, 'Not found', 'The photo was not found.');
      if (file && !isImage(file)) invalid('file', 'Upload a JPEG, PNG or WebP photo.');
      if (!file || !annotationsJson) {
        Object.assign(photo, { annotated: false, annotationsJson: null, annotatedDataUrl: undefined });
      } else {
        Object.assign(photo, { annotated: true, annotationsJson, annotatedDataUrl: await toDataUrl(file) });
      }
      return toDto(db, i, u);
    },
    deletePhoto: async (id, photoId) => {
      const { u, i } = editable(id);
      const photo = i.photos.find((p) => p.id === photoId) ?? fail(404, 'Not found', 'The photo was not found.');
      i.photos = i.photos.filter((p) => p !== photo);
      sync(i, photo.itemId, u);
      return toDto(db, i, u);
    },
    addSignature: async (id, input) => {
      const { u, i } = editable(id);
      if (input.itemId && !itemOf(i, input.itemId)) invalid('itemId', 'The checklist item was not found.');
      if (!input.imageDataUrl?.startsWith('data:image/png;base64,')) invalid('imageDataUrl', 'Sign in the box first.');
      const name = input.name?.trim() || u.name;
      if (input.itemId) i.signatures = i.signatures.filter((s) => s.itemId !== input.itemId);
      i.signatures.push({ id: newId(), itemId: input.itemId ?? null, name, signedAt: nowIso(), dataUrl: input.imageDataUrl });
      sync(i, input.itemId, u);
      return toDto(db, i, u);
    },
    deleteSignature: async (id, signatureId) => {
      const { u, i } = editable(id);
      const signature = i.signatures.find((s) => s.id === signatureId) ?? fail(404, 'Not found', 'The signature was not found.');
      i.signatures = i.signatures.filter((s) => s !== signature);
      sync(i, signature.itemId, u);
      return toDto(db, i, u);
    },
  };
}
