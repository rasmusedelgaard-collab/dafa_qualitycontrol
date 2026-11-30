import { describe, expect, it } from 'vitest';
import { createMockApi } from './mockApi';
import { demoPdfText } from './documentFiles';
import { USERS } from '../../test/renderApp';
import type { Api } from '../api';

const DK = '5a000000-0000-4000-8000-000000000001';
const incoming = '1b000000-0000-4000-8000-000000000001';

async function as(api: Api, userId: string) {
  await api.devLogin(userId);
  return api;
}

const pdf = (name = 'instruction.pdf', pages = 2) =>
  new File(
    [demoPdfText('Incoming check', Array.from({ length: pages }, (_, n) => [`Page ${n + 1}`]))],
    name,
    { type: 'application/pdf' },
  );

/** Mette (QC manager, DK) creates a work instruction for incoming inspections and sends Rev A for approval. */
async function sentForApproval(api: Api) {
  await as(api, USERS.managerDk);
  let d = await api.createDocument({ title: 'Incoming check of rubber profiles', kind: 'WorkInstruction', siteId: DK, shareWithSupplier: false, links: [{ target: 'InspectionType', targetId: incoming }] });
  expect(d.number).toMatch(/^DOC-DK-\d{4}$/);
  const draft = d.revisions[0]!;
  expect(draft).toMatchObject({ revision: 'A', status: 'Draft' });
  d = await api.updateDocumentRevision(d.id, draft.id, { changeKind: 'Content', changeNote: 'First issue.' });
  d = await api.uploadDocumentFile(d.id, draft.id, pdf(), 'en');
  expect(d.revisions[0]!.pageCount).toBe(2);
  d = await api.submitDocumentRevision(d.id, draft.id);
  expect(d.revisions[0]!.status).toBe('InReview');
  return { d, revisionId: draft.id };
}

describe('mock API: instruction documents (D1)', () => {
  it('runs a revision through approval; the uploader cannot approve it, an administrator can', async () => {
    const api = createMockApi();
    const { d, revisionId } = await sentForApproval(api);
    await expect(api.approveDocumentRevision(d.id, revisionId)).rejects.toMatchObject({ status: 403 });

    await as(api, USERS.admin);
    expect((await api.getDocumentSummary()).waitingForMe).toBe(1);
    const approved = await api.approveDocumentRevision(d.id, revisionId, 'Fine.');
    expect(approved.status).toBe('Approved');
    expect(approved.revisions[0]).toMatchObject({ status: 'Approved', revision: 'A' });
    expect(approved.history.some((h) => h.action === 'Approved')).toBe(true);

    // Rev B starts as a draft from the next letter; the current revision stays A until B is approved.
    const next = await api.newDocumentRevision(d.id, { changeKind: 'Correction', changeNote: 'Typo on page 2.' });
    expect(next.currentRevisionId).toBe(revisionId);
    expect(next.revisions.find((r) => r.status === 'Draft')?.revision).toBe('B');
  });

  it('asks the inspector to confirm reading a work instruction before submit, not before start', async () => {
    const api = createMockApi();
    const { d, revisionId } = await sentForApproval(api);
    await as(api, USERS.admin);
    await api.approveDocumentRevision(d.id, revisionId);

    await as(api, USERS.inspectorDk);
    const order = (await api.searchOrders({ kind: 'Purchase', pageSize: 500 })).items[0]!;
    const template = (await api.matchTemplates(incoming, null))[0]!;
    let i = await api.createInspection({ inspectionTypeId: incoming, templateId: template.id, orderId: order.id, lotSize: 500 });
    const instruction = i.instructions?.find((x) => x.documentId === d.id);
    expect(instruction).toMatchObject({ revision: 'A', requiresRead: true, readAt: null });
    expect(i.missing.some((m) => m.includes(d.number) && m.includes('Rev A'))).toBe(true);

    await api.readDocument(d.id, { revisionId, inspectionId: i.id });
    i = await api.getInspection(i.id);
    expect(i.instructions?.find((x) => x.documentId === d.id)?.readAt).toBeTruthy();
    expect(i.missing.some((m) => m.includes(d.number))).toBe(false);
  });

  it('refuses files that are not PDF, Office or images, whatever their name says', async () => {
    const api = createMockApi();
    await as(api, USERS.managerDk);
    const d = await api.createDocument({ title: 'Photo guide', kind: 'PhotoGuide', siteId: DK, shareWithSupplier: false });
    const fake = new File(['<html><script>alert(1)</script></html>'], 'guide.pdf', { type: 'application/pdf' });
    await expect(api.uploadDocumentFile(d.id, d.revisions[0]!.id, fake, 'en')).rejects.toMatchObject({ status: 400 });
    // An English master file is needed before the revision can be sent.
    await expect(api.submitDocumentRevision(d.id, d.revisions[0]!.id)).rejects.toMatchObject({ status: 400 });
  });

  it('shows suppliers only documents shared with them, and keeps the library from them', async () => {
    const api = createMockApi({ demoHistory: true });
    await as(api, USERS.supplierVistula);
    await expect(api.getDocuments()).rejects.toMatchObject({ status: 403 });
    const shared = await api.getSupplierDocuments();

    await as(api, USERS.admin);
    const all = (await api.getDocuments({ status: 'All', pageSize: 500 })).items;
    const sharedIds = new Set(all.filter((x) => x.shareWithSupplier && x.currentRevision).map((x) => x.id));
    expect(shared.length).toBeGreaterThan(0);
    expect(shared.every((x) => sharedIds.has(x.id))).toBe(true);
    expect(all.length).toBeGreaterThan(shared.length);
  });

  it('keeps the library to QC managers, management and administrators', async () => {
    const api = createMockApi({ demoHistory: true });
    await as(api, USERS.inspectorDk);
    await expect(api.getDocuments()).rejects.toMatchObject({ status: 403 });
    await as(api, USERS.management);
    expect((await api.getDocuments()).total).toBeGreaterThan(0);
  });
});
