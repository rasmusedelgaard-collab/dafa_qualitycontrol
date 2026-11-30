import { ApiError, type Api } from './api';
import type { FileDownload, ProblemDetails } from './types';

const BASE = '/api';

type QueryValue = string | number | boolean | null | undefined;

/** Query string. Arrays repeat the key (`siteId=a&siteId=b`). */
export function qs(params?: object): string {
  if (!params) return '';
  const sp = new URLSearchParams();
  const add = (k: string, v: QueryValue) => {
    if (v !== undefined && v !== null && v !== '') sp.append(k, String(v));
  };
  for (const [k, v] of Object.entries(params as Record<string, unknown>)) {
    if (Array.isArray(v)) for (const x of v) add(k, x as QueryValue);
    else add(k, v as QueryValue);
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

async function toProblem(res: Response): Promise<ProblemDetails> {
  const fallback: ProblemDetails = { title: res.statusText || 'Request failed', status: res.status };
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('json')) return fallback;
  try {
    const body = (await res.json()) as Partial<ProblemDetails>;
    return { ...fallback, ...body, status: res.status, title: body.title ?? fallback.title };
  } catch {
    return fallback;
  }
}

export async function send(path: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/${path}`, {
      credentials: 'include',
      ...init,
      // The API rejects state-changing requests without this header (CSRF protection).
      headers: { Accept: 'application/json', 'X-Requested-With': 'dafa-quality', ...init?.headers },
    });
  } catch {
    throw new ApiError({ title: 'Network error', status: 0, detail: 'The server could not be reached.' });
  }
  if (!res.ok) throw new ApiError(await toProblem(res));
  return res;
}

export async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await send(path, init);
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export const get = <T>(path: string) => json<T>(path);
export const del = (path: string) => json<void>(path, { method: 'DELETE' });

function withBody<T>(method: 'POST' | 'PUT', path: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
  return json<T>(path, {
    method,
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
export const post = <T>(path: string, body?: unknown, headers?: Record<string, string>) => withBody<T>('POST', path, body, headers);
export const put = <T>(path: string, body?: unknown) => withBody<T>('PUT', path, body);

function fileNameFrom(res: Response, fallback: string): string {
  const cd = res.headers.get('content-disposition') ?? '';
  const star = /filename\*=(?:UTF-8'')?([^;]+)/i.exec(cd);
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''));
    } catch {
      /* fall through */
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(cd);
  return plain?.[1]?.trim() ?? fallback;
}

export async function download(path: string, fallbackName: string): Promise<FileDownload> {
  const res = await send(path, { headers: { Accept: '*/*' } });
  return { blob: await res.blob(), fileName: fileNameFrom(res, fallbackName) };
}

export function multipart<T>(path: string, file: Blob | null, fileName: string, extra?: Record<string, string>, method = 'POST'): Promise<T> {
  const form = new FormData();
  if (file) form.append('file', file, fileName);
  for (const [k, v] of Object.entries(extra ?? {})) form.append(k, v);
  return json<T>(path, { method, body: form });
}

/** Form fields without the empty ones. */
const formFields = (fields: Record<string, string | null | undefined>): Record<string, string> =>
  Object.fromEntries(Object.entries(fields).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1] !== ''));

const codeHeader = (code?: string): Record<string, string> => (code ? { 'X-Dev-Access-Code': code } : {});

/** The .NET API. */
export function createHttpApi(): Api {
  return {
    getDevConfig: () => get('dev/config'),
    getDevUsers: (accessCode) => json('dev/users', { headers: codeHeader(accessCode) }),
    devLogin: (userId, accessCode) => post('dev/login', { userId, accessCode }, codeHeader(accessCode)),
    logout: () => post('auth/logout'),
    getMe: () => get('me'),
    setLanguage: (language) => put('me/language', { language }),
    setTheme: (theme) => put('me/theme', { theme }),
    search: (q) => get(`search${qs({ q })}`),
    checkInvitation: (token) => post('auth/invitations/check', { token }),
    acceptInvitation: (token, accessCode) => post('dev/invitations/accept', { token, accessCode }, codeHeader(accessCode)),

    getSites: () => get('sites'),
    getLookups: () => get('lookups'),
    saveProductType: (id, input) => (id ? put(`admin/reference/product-types/${id}`, input) : post('admin/reference/product-types', input)),
    saveInspectionType: (id, input) => (id ? put(`admin/reference/inspection-types/${id}`, input) : post('admin/reference/inspection-types', input)),
    saveSupplier: (id, input) => (id ? put(`admin/reference/suppliers/${id}`, input) : post('admin/reference/suppliers', input)),
    saveDefectCategory: (id, input) => (id ? put(`admin/reference/defect-categories/${id}`, input) : post('admin/reference/defect-categories', input)),
    saveDefectType: (id, input) => (id ? put(`admin/reference/defect-types/${id}`, input) : post('admin/reference/defect-types', input)),
    updateSite: (id, input) => put(`admin/reference/sites/${id}`, input),
    saveFxRates: (rates) => put('admin/reference/fx-rates', { rates }),
    getUsage: (kind, id) => get(`admin/reference/${kind}/${id}/usage`),
    deleteReference: (kind, id) => del(`admin/reference/${kind}/${id}`),

    getBranding: () => get('branding'),
    logoUrl: (theme, version) => `${BASE}/branding/logo${qs({ theme: theme === 'dark' ? 'dark' : undefined, v: version })}`,
    getGeneralSettings: () => get('admin/settings'),
    saveGeneralSettings: (input) => put('admin/settings/general', input),
    saveNotificationSettings: (input) => put('admin/settings/notifications', input),
    uploadLogo: (variant, file, raster) => {
      const form = new FormData();
      form.append('file', file, file.name);
      if (raster) form.append('raster', raster, 'logo.png');
      return json(`admin/settings/logo${qs({ variant })}`, { method: 'POST', body: form });
    },
    deleteLogo: (variant) => json(`admin/settings/logo${qs({ variant })}`, { method: 'DELETE' }),

    getSpecifications: (id) => get(`product-types/${id}/specifications`),
    saveSpecifications: (id, input) => put(`product-types/${id}/specifications`, input),
    getSpecKeys: () => get('product-types/specification-keys'),
    getItems: (query) => get(`admin/items${qs(query)}`),
    saveItem: (id, input) => (id ? put(`admin/items/${id}`, input) : post('admin/items', input)),
    getMasterData: () => get('admin/master-data'),
    saveMasterDataSync: (input) => put('admin/master-data/sync', input),
    savePowerBi: (input) => put('admin/master-data/power-bi', input),
    testMasterDataSource: (source) => post(`admin/master-data/test/${source}`),
    syncMasterData: (entity) => post(`admin/master-data/sync-now${qs({ entity })}`),
    getCustomers: (query) => get(`customers${qs(query)}`),
    lookupCustomers: (siteId) => get(`customers/lookup${qs({ siteId: siteId ?? undefined })}`),

    searchOrders: (query) => get(`orders${qs(query)}`),
    lookupOrder: (code) => get(`orders/lookup${qs({ code })}`),
    getOrder: (id) => get(`orders/${id}`),
    getOrderSourceStatus: () => get('admin/orders/status'),
    syncOrders: () => post('admin/orders/sync'),

    getTemplates: () => get('templates'),
    getTemplate: (id) => get(`templates/${id}`),
    matchTemplates: (inspectionTypeId, productTypeCode) => get(`templates/match${qs({ inspectionTypeId, productTypeCode })}`),
    previewSampling: (lotSize, s) => get(`templates/sampling${qs({ lotSize, ...s })}`),
    createTemplate: (input) => post('templates', input),
    updateTemplate: (id, input) => put(`templates/${id}`, input),
    publishTemplate: (id) => post(`templates/${id}/publish`),
    newTemplateVersion: (id) => post(`templates/${id}/new-version`),
    copyTemplate: (id) => post(`templates/${id}/copy`),
    retireTemplate: (id) => post(`templates/${id}/retire`),
    deleteTemplate: (id) => del(`templates/${id}`),
    deleteTemplateFamily: (id) => del(`templates/${id}/all`),

    getInspections: (query) => get(`inspections${qs(query)}`),
    getInspection: (id) => get(`inspections/${id}`),
    createInspection: (input) => post('inspections', input),
    updateInspection: (id, input) => put(`inspections/${id}`, input),
    answer: (id, itemId, input) => put(`inspections/${id}/answers/${encodeURIComponent(itemId)}`, input),
    submitInspection: (id, version) => post(`inspections/${id}/submit`, { version }),
    approveInspection: (id, input) => post(`inspections/${id}/approve`, input),
    returnInspection: (id, input) => post(`inspections/${id}/return`, input),
    deleteInspection: (id) => del(`inspections/${id}`),
    shareInspection: (id, input) => post(`inspections/${id}/share`, input),
    reinspect: (id, input) => post(`inspections/${id}/reinspect`, input ?? {}),
    exportInspections: (query) => download(`inspections/export${qs(query)}`, 'inspections.csv'),
    downloadReport: (id, language) => download(`inspections/${id}/report${qs({ lang: language })}`, `inspection-${language}.pdf`),

    addPhoto: (id, file, input) =>
      multipart(`inspections/${id}/photos`, file, file.type === 'image/png' ? 'photo.png' : 'photo.jpg', formFields({ itemId: input.itemId, defectId: input.defectId, caption: input.caption, deviceTakenAt: input.deviceTakenAt })),
    annotatePhoto: (id, photoId, file, annotationsJson) => multipart(`inspections/${id}/photos/${photoId}/annotation`, file, 'annotated.jpg', formFields({ annotationsJson }), 'PUT'),
    deletePhoto: (id, photoId) => json(`inspections/${id}/photos/${photoId}`, { method: 'DELETE' }),
    photoUrl: (id, photoId, annotated) => `${BASE}/inspections/${id}/photos/${photoId}${annotated ? '?annotated=true' : ''}`,
    addSignature: (id, input) => post(`inspections/${id}/signatures`, input),
    deleteSignature: (id, signatureId) => json(`inspections/${id}/signatures/${signatureId}`, { method: 'DELETE' }),
    addDefect: (id, input) => post(`inspections/${id}/defects`, input),
    updateDefect: (id, defectId, input) => put(`inspections/${id}/defects/${defectId}`, input),
    deleteDefect: (id, defectId) => json(`inspections/${id}/defects/${defectId}`, { method: 'DELETE' }),
    getDefects: (query) => get(`defects${qs(query)}`),
    signatureUrl: (id, signatureId) => `${BASE}/inspections/${id}/signatures/${signatureId}`,

    getQualityDashboard: (query) => get(`dashboards/quality${qs(query)}`),
    exportQualityDashboard: (query, table) => download(`dashboards/quality/export${qs({ ...query, table })}`, 'quality-dashboard.csv'),
    getCopqDashboard: (query) => get(`dashboards/copq${qs(query)}`),
    exportCopqDashboard: (query) => download(`dashboards/copq/export${qs(query)}`, 'cost-of-poor-quality.csv'),
    getSupplierScorecard: (query) => get(`dashboards/suppliers${qs(query)}`),
    exportSupplierScorecard: (query) => download(`dashboards/suppliers/export${qs(query)}`, 'supplier-scorecard.csv'),
    getSupplierDetail: (id, query) => get(`dashboards/suppliers/${id}${qs(query)}`),
    getRecordsDashboard: (query) => get(`dashboards/records${qs(query)}`),
    exportRecordsDashboard: (query) => download(`dashboards/records/export${qs(query)}`, 'complaints-ncrs.csv'),
    getDashboardItems: () => get('dashboards/items'),

    getCapas: (query) => get(`capas${qs(query)}`),
    exportCapas: (query) => download(`capas/export${qs(query)}`, 'capas.csv'),
    getCapa: (id) => get(`capas/${id}`),
    createCapa: (input) => post('capas', input),
    updateCapa: (id, input) => put(`capas/${id}`, input),
    deleteCapa: (id) => del(`capas/${id}`),
    startCapa: (id, input) => post(`capas/${id}/start`, input),
    submitCapa: (id, input) => post(`capas/${id}/submit`, input),
    closeCapa: (id, input) => post(`capas/${id}/close`, input),
    returnCapa: (id, input) => post(`capas/${id}/return`, input),
    addCapaAction: (id, input) => post(`capas/${id}/actions`, input),
    updateCapaAction: (id, actionId, input) => put(`capas/${id}/actions/${actionId}`, input),
    completeCapaAction: (id, actionId, input) => post(`capas/${id}/actions/${actionId}/complete`, input),
    deleteCapaAction: (id, actionId) => json(`capas/${id}/actions/${actionId}`, { method: 'DELETE' }),
    getSupplierEscalationText: () => get('capas/supplier-escalation'),
    saveSupplierEscalationText: (text) => put('admin/capa/supplier-escalation', text),

    getSupplierSummary: () => get('supplier/summary'),
    // Release 4, batch H
    startEightD: (id, version) => post(`capas/${id}/8d`, { version }),
    stopEightD: (id, version) => post(`capas/${id}/8d/stop`, { version }),
    updateDiscipline: (id, step, input) => put(`capas/${id}/8d/${step}`, input),
    downloadCapaReport: (id, language) => download(`capas/${id}/report${qs({ lang: language })}`, `capa-${language}.pdf`),
    getComplaints: (query) => get(`complaints${qs(query)}`),
    exportComplaints: (query) => download(`complaints/export${qs({ ...query, page: undefined, pageSize: undefined })}`, 'complaints.csv'),
    getComplaint: (id) => get(`complaints/${id}`),
    createComplaint: (input) => post('complaints', input),
    updateComplaint: (id, input) => put(`complaints/${id}`, input),
    startComplaint: (id, version) => post(`complaints/${id}/start`, { version }),
    respondComplaint: (id, input) => post(`complaints/${id}/respond`, input),
    closeComplaint: (id, input) => post(`complaints/${id}/close`, input),
    reopenComplaint: (id, input) => post(`complaints/${id}/reopen`, input),
    linkComplaint: (id, input) => post(`complaints/${id}/links`, input),
    unlinkComplaint: (id, kind, targetId) => json(`complaints/${id}/links/${kind}${qs({ targetId })}`, { method: 'DELETE' }),
    raiseComplaintCapa: (id) => post(`complaints/${id}/capa`),
    raiseComplaintNcr: (id, input) => post(`complaints/${id}/ncr`, input),
    addComplaintAttachment: (id, file, fileName, caption) => multipart(`complaints/${id}/attachments`, file, fileName, formFields({ caption })),
    deleteComplaintAttachment: (id, attachmentId) => json(`complaints/${id}/attachments/${attachmentId}`, { method: 'DELETE' }),
    complaintAttachmentUrl: (id, attachmentId, download) => `${BASE}/complaints/${id}/attachments/${attachmentId}${download ? '?download=true' : ''}`,
    getSelfInspections: (query) => get(`self-inspections${qs(query)}`),
    exportSelfInspections: (query) => download(`self-inspections/export${qs({ ...query, page: undefined, pageSize: undefined })}`, 'self-inspections.csv'),
    getSelfInspection: (id) => get(`self-inspections/${id}`),
    createSelfInspection: (input) => post('self-inspections', input),
    reviewSelfInspection: (id, input) => post(`self-inspections/${id}/review`, input),
    cancelSelfInspection: (id, input) => post(`self-inspections/${id}/cancel`, input),
    selfInspectionPhotoUrl: (id, photoId) => `${BASE}/self-inspections/${id}/photos/${photoId}`,
    getSelfInspectionSettings: () => get('admin/self-inspection-settings'),
    saveSelfInspectionSettings: (input) => put('admin/self-inspection-settings', input),
    getSupplierSelfInspections: (query) => get(`supplier/self-inspections${qs(query)}`),
    getSupplierSelfInspection: (id) => get(`supplier/self-inspections/${id}`),
    answerSelfInspection: (id, itemId, input) => put(`supplier/self-inspections/${id}/answers/${encodeURIComponent(itemId)}`, input),
    addSelfInspectionPhoto: (id, file, itemId) => multipart(`supplier/self-inspections/${id}/photos`, file, file.type === 'image/png' ? 'photo.png' : 'photo.jpg', formFields({ itemId })),
    deleteSelfInspectionPhoto: (id, photoId) => json(`supplier/self-inspections/${id}/photos/${photoId}`, { method: 'DELETE' }),
    supplierSelfInspectionPhotoUrl: (id, photoId) => `${BASE}/supplier/self-inspections/${id}/photos/${photoId}`,
    submitSelfInspection: (id, input) => post(`supplier/self-inspections/${id}/submit`, input),
    getGallery: (query) => get(`gallery${qs(query)}`),
    getSupplierGallery: (query) => get(`supplier/gallery${qs(query)}`),

    getSupplierInspections: (query) => get(`supplier/inspections${qs(query)}`),
    getSupplierInspection: (id) => get(`supplier/inspections/${id}`),
    supplierPhotoUrl: (id, photoId, annotated) => `${BASE}/supplier/inspections/${id}/photos/${photoId}${annotated ? '?annotated=true' : ''}`,
    getSupplierDefects: (query) => get(`supplier/defects${qs(query)}`),
    getSupplierCapas: (query) => get(`supplier/capas${qs(query)}`),
    getSupplierCapa: (id) => get(`supplier/capas/${id}`),
    getSupplierNcrs: (query) => get(`supplier/ncrs${qs(query)}`),
    getSupplierNcr: (id) => get(`supplier/ncrs/${id}`),
    getApprovalSummary: () => get('approvals/summary'),
    getSupplierSampling: (supplierId) => get(`suppliers/${supplierId}/sampling`),
    overrideSampling: (stateId, input) => post(`sampling-states/${stateId}/override`, input),
    getFlowSettings: () => get('admin/flow'),
    saveSwitchingSettings: (input) => put('admin/flow/switching', input),
    saveApprovalRules: (input) => put('admin/flow/approvals', input),
    saveNcrBoard: (input) => put('admin/flow/boards', input),
    getConcessions: (query) => get(`concessions${qs(query)}`),
    exportConcessions: (query) => download(`concessions/export${qs(query)}`, 'concessions.csv'),
    getConcession: (id) => get(`concessions/${id}`),
    createConcession: (input) => post('concessions', input),
    decideConcession: (id, input) => post(`concessions/${id}/decide`, input),
    withdrawConcession: (id, version) => post(`concessions/${id}/withdraw`, { version }),
    getNcrs: (query) => get(`ncrs${qs(query)}`),
    exportNcrs: (query) => download(`ncrs/export${qs(query)}`, 'ncrs.csv'),
    getNcr: (id) => get(`ncrs/${id}`),
    createNcr: (input) => post('ncrs', input),
    updateNcr: (id, input) => put(`ncrs/${id}`, input),
    startNcrReview: (id, version) => post(`ncrs/${id}/review`, { version }),
    recommendNcr: (id, input) => post(`ncrs/${id}/recommend`, input),
    decideNcr: (id, input) => post(`ncrs/${id}/decide`, input),
    closeNcr: (id, input) => post(`ncrs/${id}/close`, input),
    shareNcr: (id, input) => post(`ncrs/${id}/share`, input),
    raiseNcrCapa: (id) => post(`ncrs/${id}/capa`),
    requestNcrConcession: (id, input) => post(`ncrs/${id}/concession`, input),
    reinspectNcr: (id) => post(`ncrs/${id}/reinspect`, {}),
    respondSupplierCapa: (id, input) => put(`supplier/capas/${id}`, input),
    addSupplierCapaAction: (id, input) => post(`supplier/capas/${id}/actions`, input),
    updateSupplierCapaAction: (id, actionId, input) => put(`supplier/capas/${id}/actions/${actionId}`, input),
    completeSupplierCapaAction: (id, actionId, input) => post(`supplier/capas/${id}/actions/${actionId}/complete`, input),
    deleteSupplierCapaAction: (id, actionId) => json(`supplier/capas/${id}/actions/${actionId}`, { method: 'DELETE' }),

    getDocuments: (query) => get(`documents${qs(query)}`),
    getDocumentSummary: () => get('documents/summary'),
    exportDocuments: (query) => download(`documents/export${qs({ ...query, page: undefined, pageSize: undefined })}`, 'documents.csv'),
    getLinkedDocuments: (target, targetId) => get(`documents/linked${qs({ target, targetId })}`),
    getDocument: (id) => get(`documents/${id}`),
    createDocument: (input) => post('documents', input),
    updateDocument: (id, input) => put(`documents/${id}`, input),
    retireDocument: (id, input) => post(`documents/${id}/retire`, input),
    recordDocumentReview: (id, comment) => post(`documents/${id}/reviewed`, { comment: comment ?? null }),
    linkDocument: (id, input) => post(`documents/${id}/links`, input),
    unlinkDocument: (id, linkId) => json(`documents/${id}/links/${linkId}`, { method: 'DELETE' }),
    readDocument: (id, input) => post(`documents/${id}/read`, input),
    remindDocumentReaders: (id) => post(`documents/${id}/remind`),
    exportDocumentReaders: (id) => download(`documents/${id}/readers/export`, 'document-readers.csv'),
    newDocumentRevision: (id, input) => post(`documents/${id}/revisions`, input),
    updateDocumentRevision: (id, revisionId, input) => put(`documents/${id}/revisions/${revisionId}`, input),
    deleteDocumentDraft: async (id, revisionId) => (await json(`documents/${id}/revisions/${revisionId}`, { method: 'DELETE' })) ?? null,
    uploadDocumentFile: (id, revisionId, file, language) => multipart(`documents/${id}/revisions/${revisionId}/files`, file, file.name, { language }),
    deleteDocumentFile: (id, revisionId, fileId) => json(`documents/${id}/revisions/${revisionId}/files/${fileId}`, { method: 'DELETE' }),
    submitDocumentRevision: (id, revisionId) => post(`documents/${id}/revisions/${revisionId}/submit`),
    approveDocumentRevision: (id, revisionId, comment) => post(`documents/${id}/revisions/${revisionId}/approve`, { comment: comment ?? null }),
    returnDocumentRevision: (id, revisionId, comment) => post(`documents/${id}/revisions/${revisionId}/return`, { comment }),
    documentFileUrl: (id, revisionId, language, dl) => `${BASE}/documents/${id}/revisions/${revisionId}/file${qs({ lang: language, download: dl ? true : undefined })}`,
    getSupplierDocuments: () => get('supplier/documents'),
    supplierDocumentUrl: (id, language, dl) => `${BASE}/supplier/documents/${id}/file${qs({ lang: language, download: dl ? true : undefined })}`,

    getUsers: () => get('admin/users'),
    createInternalUser: (input) => post('admin/users', input),
    inviteSupplierUser: (input) => post('admin/users/suppliers', input),
    updateUser: (id, input) => put(`admin/users/${id}`, input),
    resendInvitation: (id) => post(`admin/users/${id}/invite`),
    setUserActive: (id, active) => post(`admin/users/${id}/${active ? 'reactivate' : 'deactivate'}`),
    anonymiseUser: (id) => post(`admin/users/${id}/anonymise`),

    getNotifications: () => get('notifications'),
    markNotificationRead: (id) => post(`notifications/${id}/read`),
    markAllNotificationsRead: () => post('notifications/read'),
    getNotificationPreferences: () => get('me/notifications'),
    saveNotificationPreferences: (preferences) => put('me/notifications', { preferences }),

    getAudit: (query) => get(`admin/system/audit${qs(query)}`),
    getAuditOptions: () => get('admin/system/audit/options'),
    exportAudit: (query) => download(`admin/system/audit/export${qs({ ...query, page: undefined, pageSize: undefined })}`, 'audit-log.csv'),
    getRetention: () => get('admin/retention'),
    saveRetention: (input) => put('admin/retention', input),
    runRetention: () => post('admin/retention/run'),
    getRetentionReview: () => get('admin/retention/review'),
    confirmRetentionReview: (ids) => post('admin/retention/review/delete', { ids }),
    getOutbox: () => get('admin/system/outbox'),
    runJobs: () => post('admin/system/jobs/run'),

    getEmailStatus: () => get('admin/email'),
    sendTestEmail: (to) => post('admin/email/test', { to: to ?? null }),
    retryEmail: (id) => post(`admin/email/outbox/${id}/retry`),
    retryFailedEmails: () => post('admin/email/outbox/retry-failed'),

    getReporting: () => get('admin/reporting'),
    createReportingKey: (input) => post('admin/reporting/keys', input),
    revokeReportingKey: (id) => post(`admin/reporting/keys/${id}/revoke`),
    deleteReportingKey: (id) => del(`admin/reporting/keys/${id}`),

    getAiStatus: () => get('ai/status'),
    suggestDefectTypes: (input) => post('ai/defect-suggestions', input),
    suggestRootCause: (capaId, notes) => post(`ai/capas/${capaId}/root-cause`, { notes: notes ?? null }),
    recordAiAccepted: (input) => post('ai/accepted', input),
    getAiAdmin: () => get('admin/ai'),
    saveAiSettings: (input) => put('admin/ai', input),
    testAi: () => post('admin/ai/test'),
  };
}
