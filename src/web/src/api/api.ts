import type {
  AiAcceptInput,
  AiAdmin,
  AiSettingsInput,
  AiStatus,
  AiTestResult,
  DefectSuggestionInput,
  DefectSuggestions,
  EmailRetryResult,
  EmailStatus,
  EmailTestResult,
  ReportingKey,
  ReportingKeyCreated,
  ReportingKeyInput,
  ReportingOverview,
  RootCauseSuggestion,
  ProductSpecifications,
  ProductSpecificationsInput,
  SpecKey,
  AdminUser,
  CreateInternalUserInput,
  InvitationInfo,
  InviteSupplierUserInput,
  UpdateUserInput,
  SupplierCapa,
  SupplierCapaActionInput,
  SupplierCapaQuery,
  SupplierCapaSummary,
  SupplierCapaUpdateInput,
  SupplierDefect,
  SupplierDefectQuery,
  SupplierInspection,
  SupplierInspectionQuery,
  SupplierInspectionSummary,
  SupplierSummary,
  AuditEvent,
  AuditOptions,
  AuditQuery,
  RetentionInput,
  RetentionOverview,
  RetentionReview,
  RetentionRun,
  Capa,
  CapaActionInput,
  CapaListItem,
  CapaQuery,
  CapaTransitionInput,
  CreateCapaInput,
  SupplierEscalationText,
  Text,
  UpdateCapaInput,
  CopqDashboard,
  DashboardQuery,
  QualityExportTable,
  SupplierDetail,
  SupplierScorecard,
  QualityDashboard,
  RecordsDashboard,
  DashboardItem,
  Customer,
  CustomerQuery,
  CustomerRef,
  DefectCategory,
  DefectCategoryInput,
  DefectInput,
  DefectPage,
  DefectQuery,
  DefectType,
  DefectTypeInput,
  FileDownload,
  FxRate,
  InspectionType,
  InspectionTypeInput,
  Lookups,
  AnswerInput,
  CreateInspectionInput,
  Inspection,
  InspectionQuery,
  InspectionResult,
  InspectionSummary,
  Order,
  OrderQuery,
  OrderSourceStatus,
  OrderSyncResult,
  SamplingResult,
  SamplingSettings,
  Template,
  TemplateInput,
  TemplateSummary,
  ProductType,
  ProductTypeInput,
  SiteInput,
  Supplier,
  SupplierInput,
  DevConfig,
  DevUser,
  Id,
  JobResult,
  LanguageCode,
  Me,
  NotificationList,
  OutboxMessage,
  Paged,
  PhotoUploadInput,
  ProblemDetails,
  SignatureInput,
  Site,
  SearchResult,
  ThemePreference,
  Branding,
  ConnectionTest,
  GeneralSettings,
  Item,
  ItemInput,
  ItemQuery,
  LogoVariant,
  MasterDataEntity,
  MasterDataSync,
  MasterDataSyncInput,
  NotificationAdminSettings,
  NotificationPreference,
  PowerBiSettingsInput,
  Usage,
  UsageKind,
  ApprovalSummary,
  Concession,
  ConcessionDecisionInput,
  ConcessionListItem,
  ConcessionQuery,
  CreateConcessionInput,
  CreateNcrInput,
  FlowSettings,
  ApprovalRules,
  NcrBoard,
  Ncr,
  NcrDisposition,
  NcrListItem,
  NcrQuery,
  SupplierNcr,
  SupplierSampling,
  SwitchingSettings,
  SwitchOverrideInput,
  UpdateNcrInput,
  CreateDocumentInput,
  DocumentLinkInput,
  DocumentLanguage,
  DocumentListItem,
  DocumentQuery,
  DocumentSummary,
  DocumentTarget,
  InstructionDocument,
  LinkedDocument,
  RevisionInput,
  SupplierDocument,
  UpdateDocumentInput,
  CapaDisciplineInput,
  Complaint,
  ComplaintInput,
  ComplaintLinkKind,
  ComplaintListItem,
  ComplaintQuery,
  CreateSelfInspectionInput,
  GalleryPhoto,
  GalleryQuery,
  SelfInspection,
  SelfInspectionDecision,
  SelfInspectionListItem,
  SelfInspectionQuery,
  SelfInspectionSettings,
} from './types';

function firstFieldMessage(problem: ProblemDetails): string | undefined {
  for (const v of Object.values(problem.errors ?? {})) {
    const m = (Array.isArray(v) ? v : [v]).find((x) => typeof x === 'string' && x.trim() !== '');
    if (m) return m;
  }
  return undefined;
}

/** Error thrown by both API implementations; carries the RFC 7807 problem. */
export class ApiError extends Error {
  readonly status: number;
  readonly problem: ProblemDetails;

  constructor(problem: ProblemDetails) {
    super((problem.status === 400 ? firstFieldMessage(problem) : undefined) ?? problem.detail ?? problem.title);
    this.name = 'ApiError';
    this.status = problem.status;
    this.problem = problem;
  }
}

/**
 * The one interface the UI talks to. `client.ts` implements it over fetch against the .NET API;
 * `mock/mockApi.ts` implements it in the browser. Grows with each backlog task.
 */
export interface Api {
  // Session
  getDevConfig(): Promise<DevConfig>;
  getDevUsers(accessCode?: string): Promise<DevUser[]>;
  devLogin(userId: Id, accessCode?: string): Promise<Me>;
  logout(): Promise<void>;
  getMe(): Promise<Me>;
  setLanguage(language: LanguageCode): Promise<void>;
  /** Light, dark or system, stored with the user. */
  setTheme(theme: ThemePreference): Promise<void>;
  /** Global search: what the user can see, grouped by kind (at least two characters). */
  search(q: string): Promise<SearchResult>;
  /** Whether an invitation link can still be used, and whose it is (before sign-in). */
  checkInvitation(token: string): Promise<InvitationInfo>;
  /** Dev mode: use the invitation and sign in as the invited supplier user. */
  acceptInvitation(token: string, accessCode?: string): Promise<Me>;

  // Reference data
  getSites(): Promise<Site[]>;
  getLookups(): Promise<Lookups>;
  /** Admin: `id` null creates. */
  saveProductType(id: Id | null, input: ProductTypeInput): Promise<ProductType>;
  /** Release 4 (P05): a product type's specification (internal users; admins save). */
  getSpecifications(productTypeId: Id): Promise<ProductSpecifications>;
  saveSpecifications(productTypeId: Id, input: ProductSpecificationsInput): Promise<ProductSpecifications>;
  /** Characteristic keys in use, for binding measurements in the checklist editor. */
  getSpecKeys(): Promise<SpecKey[]>;
  saveInspectionType(id: Id | null, input: InspectionTypeInput): Promise<InspectionType>;
  saveSupplier(id: Id | null, input: SupplierInput): Promise<Supplier>;
  saveDefectCategory(id: Id | null, input: DefectCategoryInput): Promise<DefectCategory>;
  saveDefectType(id: Id | null, input: DefectTypeInput): Promise<DefectType>;
  updateSite(id: Id, input: SiteInput): Promise<Site>;
  saveFxRates(rates: FxRate[]): Promise<FxRate[]>;
  /** Admin: whether a product type, defect category or defect type was never used (and may be deleted). */
  getUsage(kind: UsageKind, id: Id): Promise<Usage>;
  /** Admin: only when never used (409 otherwise). A category goes with its unused types. */
  deleteReference(kind: UsageKind, id: Id): Promise<void>;

  // Branding (anonymous) and general settings (admins)
  getBranding(): Promise<Branding>;
  /** Address of the logo for an <img>; the dark one falls back to the light one. */
  logoUrl(theme: LogoVariant, version: string | null): string;
  getGeneralSettings(): Promise<GeneralSettings>;
  saveGeneralSettings(input: { maxUploadMb: number }): Promise<GeneralSettings>;
  saveNotificationSettings(input: NotificationAdminSettings): Promise<GeneralSettings>;
  /** PNG, JPEG or SVG; `raster` is a PNG copy of an SVG for the PDF report. */
  uploadLogo(variant: LogoVariant, file: File, raster: Blob | null): Promise<GeneralSettings>;
  deleteLogo(variant: LogoVariant): Promise<GeneralSettings>;

  // Items and master data sync (admins)
  getItems(query?: ItemQuery): Promise<Paged<Item>>;
  saveItem(id: Id | null, input: ItemInput): Promise<Item>;
  getMasterData(): Promise<MasterDataSync>;
  saveMasterDataSync(input: MasterDataSyncInput): Promise<MasterDataSync>;
  savePowerBi(input: PowerBiSettingsInput): Promise<MasterDataSync>;
  testMasterDataSource(source: 'sql' | 'power-bi'): Promise<ConnectionTest>;
  /** One entity, or every entity that has a source. */
  syncMasterData(entity?: MasterDataEntity): Promise<MasterDataSync>;
  /** Round 3, batch B: the customer list (read only; Settings › Customers). */
  getCustomers(query?: CustomerQuery): Promise<Paged<Customer>>;
  /** Active customers of a site (or of every site the user sees) for a picker. */
  lookupCustomers(siteId?: Id | null): Promise<CustomerRef[]>;

  // Orders
  searchOrders(query?: OrderQuery): Promise<Paged<Order>>;
  /** Orders matching a scanned barcode or QR code (prefixes such as "PO:" are allowed). */
  lookupOrder(code: string): Promise<Order[]>;
  getOrder(id: Id): Promise<Order>;
  /** Admin. */
  getOrderSourceStatus(): Promise<OrderSourceStatus[]>;
  syncOrders(): Promise<OrderSyncResult>;

  // Checklist templates (admins change; everyone internal reads published ones)
  getTemplates(): Promise<TemplateSummary[]>;
  getTemplate(id: Id): Promise<Template>;
  matchTemplates(inspectionTypeId: Id, productTypeCode?: string | null): Promise<TemplateSummary[]>;
  previewSampling(lotSize: number, sampling: SamplingSettings): Promise<SamplingResult>;
  createTemplate(input: TemplateInput): Promise<Template>;
  updateTemplate(id: Id, input: TemplateInput): Promise<Template>;
  publishTemplate(id: Id): Promise<Template>;
  newTemplateVersion(id: Id): Promise<Template>;
  copyTemplate(id: Id): Promise<Template>;
  retireTemplate(id: Id): Promise<Template>;
  deleteTemplate(id: Id): Promise<void>;
  /** A checklist no inspection ever used: every version (409 otherwise). */
  deleteTemplateFamily(id: Id): Promise<void>;

  // Inspections
  getInspections(query?: InspectionQuery): Promise<Paged<InspectionSummary>>;
  getInspection(id: Id): Promise<Inspection>;
  createInspection(input: CreateInspectionInput): Promise<Inspection>;
  updateInspection(id: Id, input: { version: Id; lotSize: number; comment: string | null }): Promise<Inspection>;
  /** Saves one answer; returns the inspection with outcomes and result recomputed. */
  answer(id: Id, itemId: string, input: AnswerInput): Promise<Inspection>;
  submitInspection(id: Id, version: Id): Promise<Inspection>;
  approveInspection(id: Id, input: { version: Id; result?: InspectionResult | null; comment?: string | null }): Promise<Inspection>;
  returnInspection(id: Id, input: { version: Id; comment: string }): Promise<Inspection>;
  deleteInspection(id: Id): Promise<void>;
  /** Share an approved or closed inspection with its supplier, or take it back (QC manager of the site or admin). */
  shareInspection(id: Id, input: { version: Id; shared: boolean }): Promise<Inspection>;
  /** Release 4 (P01): a linked re-inspection of a failed lot or one with defects on hold, rework or sorting. */
  reinspect(id: Id, input?: { lotSize?: number | null }): Promise<Inspection>;
  /** The register as CSV (same filters as getInspections). */
  exportInspections(query?: InspectionQuery): Promise<FileDownload>;
  /** The inspection report as PDF in the given language (any status; drafts are marked as not approved). */
  downloadReport(id: Id, language: LanguageCode): Promise<FileDownload>;

  // Photos and signatures
  addPhoto(id: Id, file: Blob, input: PhotoUploadInput): Promise<Inspection>;
  /** Saves the drawing and the flattened image; `file` null removes the annotation. */
  annotatePhoto(id: Id, photoId: Id, file: Blob | null, annotationsJson: string | null): Promise<Inspection>;
  deletePhoto(id: Id, photoId: Id): Promise<Inspection>;
  /** Address of the photo for an <img>; `annotated` gives the drawn-on version when there is one. */
  photoUrl(id: Id, photoId: Id, annotated?: boolean): string;
  addSignature(id: Id, input: SignatureInput): Promise<Inspection>;
  deleteSignature(id: Id, signatureId: Id): Promise<Inspection>;
  signatureUrl(id: Id, signatureId: Id): string;

  // Defects
  addDefect(id: Id, input: DefectInput): Promise<Inspection>;
  updateDefect(id: Id, defectId: Id, input: DefectInput): Promise<Inspection>;
  deleteDefect(id: Id, defectId: Id): Promise<Inspection>;
  getDefects(query?: DefectQuery): Promise<DefectPage>;

  // Dashboards (QC managers: their sites; Management and Admin: all sites)
  getQualityDashboard(query?: DashboardQuery): Promise<QualityDashboard>;
  /** One table as CSV: the summary (monthly trend, sites, totals; default), Pareto, severity, results or workload. */
  exportQualityDashboard(query?: DashboardQuery, table?: QualityExportTable): Promise<FileDownload>;
  getCopqDashboard(query?: DashboardQuery): Promise<CopqDashboard>;
  exportCopqDashboard(query?: DashboardQuery): Promise<FileDownload>;
  getSupplierScorecard(query?: DashboardQuery): Promise<SupplierScorecard>;
  exportSupplierScorecard(query?: DashboardQuery): Promise<FileDownload>;
  getSupplierDetail(supplierId: Id, query?: DashboardQuery): Promise<SupplierDetail>;
  /** Round 3, batch B: complaints and NCRs. */
  getRecordsDashboard(query?: DashboardQuery): Promise<RecordsDashboard>;
  exportRecordsDashboard(query?: DashboardQuery): Promise<FileDownload>;
  /** Round 3, batch B: the item filter's choices. */
  getDashboardItems(): Promise<DashboardItem[]>;

  // CAPA (internal users see the CAPAs of their sites; QC managers and admins raise them)
  getCapas(query?: CapaQuery): Promise<Paged<CapaListItem>>;
  /** The CAPA list as CSV (same filters as getCapas). */
  exportCapas(query?: CapaQuery): Promise<FileDownload>;
  getCapa(id: Id): Promise<Capa>;
  createCapa(input: CreateCapaInput): Promise<Capa>;
  updateCapa(id: Id, input: UpdateCapaInput): Promise<Capa>;
  /** Only an open CAPA without completed actions (QC manager). */
  deleteCapa(id: Id): Promise<void>;
  /** Open → InProgress. */
  startCapa(id: Id, input: CapaTransitionInput): Promise<Capa>;
  /** → Verification (root cause, a corrective/preventive action and all actions done). */
  submitCapa(id: Id, input: CapaTransitionInput): Promise<Capa>;
  /** Verification → Closed; the comment (verification of effectiveness) is required. */
  closeCapa(id: Id, input: CapaTransitionInput): Promise<Capa>;
  /** Verification → InProgress; the comment is required. */
  returnCapa(id: Id, input: CapaTransitionInput): Promise<Capa>;
  addCapaAction(id: Id, input: CapaActionInput): Promise<Capa>;
  updateCapaAction(id: Id, actionId: Id, input: CapaActionInput): Promise<Capa>;
  /** Marks an action done (or open again with `done: false`); the action's owner may do this too. */
  completeCapaAction(id: Id, actionId: Id, input: { done: boolean; note?: string | null }): Promise<Capa>;
  deleteCapaAction(id: Id, actionId: Id): Promise<Capa>;
  /** How to escalate to a supplier (admin-maintained, four languages). */
  getSupplierEscalationText(): Promise<SupplierEscalationText>;
  /** Admin. */
  saveSupplierEscalationText(text: Text): Promise<SupplierEscalationText>;

  // Release 4, batch F: what waits for the user, switching, concessions and NCRs
  /** First approvals, second approvals, concessions and NCR reviews waiting for the user. */
  getApprovalSummary(): Promise<ApprovalSummary>;
  /** AQL switching states and history of a supplier (internal users; admins override). */
  getSupplierSampling(supplierId: Id): Promise<SupplierSampling>;
  overrideSampling(stateId: Id, input: SwitchOverrideInput): Promise<SupplierSampling>;
  /** Admin: Settings › Approvals, sampling switching and NCR review boards. */
  getFlowSettings(): Promise<FlowSettings>;
  saveSwitchingSettings(input: SwitchingSettings): Promise<FlowSettings>;
  saveApprovalRules(input: ApprovalRules): Promise<FlowSettings>;
  saveNcrBoard(input: NcrBoard): Promise<FlowSettings>;
  getConcessions(query?: ConcessionQuery): Promise<Paged<ConcessionListItem>>;
  exportConcessions(query?: ConcessionQuery): Promise<FileDownload>;
  getConcession(id: Id): Promise<Concession>;
  createConcession(input: CreateConcessionInput): Promise<Concession>;
  decideConcession(id: Id, input: ConcessionDecisionInput): Promise<Concession>;
  withdrawConcession(id: Id, version: Id): Promise<Concession>;
  getNcrs(query?: NcrQuery): Promise<Paged<NcrListItem>>;
  exportNcrs(query?: NcrQuery): Promise<FileDownload>;
  getNcr(id: Id): Promise<Ncr>;
  createNcr(input: CreateNcrInput): Promise<Ncr>;
  updateNcr(id: Id, input: UpdateNcrInput): Promise<Ncr>;
  /** Open → In review: the site's board members are asked for a recommendation. */
  startNcrReview(id: Id, version: Id): Promise<Ncr>;
  recommendNcr(id: Id, input: { recommendation: NcrDisposition; comment?: string | null }): Promise<Ncr>;
  /** In review → Decided (QC manager); use as is needs an approved concession. */
  decideNcr(id: Id, input: { version: Id; disposition: NcrDisposition; comment?: string | null }): Promise<Ncr>;
  closeNcr(id: Id, input: { version: Id; comment?: string | null }): Promise<Ncr>;
  shareNcr(id: Id, input: { version: Id; shared: boolean }): Promise<Ncr>;
  raiseNcrCapa(id: Id): Promise<Ncr>;
  requestNcrConcession(id: Id, input: CreateConcessionInput): Promise<Ncr>;
  reinspectNcr(id: Id): Promise<Ncr>;

  // Release 4, batch G (D1): instruction documents (QC managers, Management and admins see the library)
  getDocuments(query?: DocumentQuery): Promise<Paged<DocumentListItem>>;
  getDocumentSummary(): Promise<DocumentSummary>;
  exportDocuments(query?: DocumentQuery): Promise<FileDownload>;
  /** What applies to a product type, inspection type or item (an item also lists what it inherits). */
  getLinkedDocuments(target: DocumentTarget, targetId: Id): Promise<LinkedDocument[]>;
  getDocument(id: Id): Promise<InstructionDocument>;
  createDocument(input: CreateDocumentInput): Promise<InstructionDocument>;
  updateDocument(id: Id, input: UpdateDocumentInput): Promise<InstructionDocument>;
  retireDocument(id: Id, input: { version: Id; reason: string }): Promise<InstructionDocument>;
  /** The periodic review is done: the next one is set from today. */
  recordDocumentReview(id: Id, comment?: string | null): Promise<InstructionDocument>;
  linkDocument(id: Id, input: DocumentLinkInput): Promise<InstructionDocument>;
  unlinkDocument(id: Id, linkId: Id): Promise<InstructionDocument>;
  /** "I have read this" for a revision (optionally on an inspection). */
  readDocument(id: Id, input: { revisionId: Id; inspectionId?: Id | null }): Promise<{ readAt: string }>;
  remindDocumentReaders(id: Id): Promise<InstructionDocument>;
  exportDocumentReaders(id: Id): Promise<FileDownload>;
  newDocumentRevision(id: Id, input: RevisionInput): Promise<InstructionDocument>;
  updateDocumentRevision(id: Id, revisionId: Id, input: RevisionInput): Promise<InstructionDocument>;
  /** A draft; returns null when the document had nothing else and is gone too. */
  deleteDocumentDraft(id: Id, revisionId: Id): Promise<InstructionDocument | null>;
  uploadDocumentFile(id: Id, revisionId: Id, file: File, language: DocumentLanguage): Promise<InstructionDocument>;
  deleteDocumentFile(id: Id, revisionId: Id, fileId: Id): Promise<InstructionDocument>;
  submitDocumentRevision(id: Id, revisionId: Id): Promise<InstructionDocument>;
  approveDocumentRevision(id: Id, revisionId: Id, comment?: string | null): Promise<InstructionDocument>;
  returnDocumentRevision(id: Id, revisionId: Id, comment: string): Promise<InstructionDocument>;
  /** Address of a revision's file; PDFs and images open inline unless `download`. */
  documentFileUrl(id: Id, revisionId: Id, language?: string | null, download?: boolean): string;
  /** Shared documents (supplier users). */
  getSupplierDocuments(): Promise<SupplierDocument[]>;
  supplierDocumentUrl(id: Id, language?: string | null, download?: boolean): string;

  // Release 4, batch H (P07): the 8D report on a CAPA and the CAPA PDF
  startEightD(id: Id, version: Id): Promise<Capa>;
  stopEightD(id: Id, version: Id): Promise<Capa>;
  updateDiscipline(id: Id, step: number, input: CapaDisciplineInput): Promise<Capa>;
  downloadCapaReport(id: Id, language: LanguageCode): Promise<FileDownload>;

  // Release 4, batch H (P18): customer complaints (internal users of the site)
  getComplaints(query?: ComplaintQuery): Promise<Paged<ComplaintListItem>>;
  exportComplaints(query?: ComplaintQuery): Promise<FileDownload>;
  getComplaint(id: Id): Promise<Complaint>;
  createComplaint(input: ComplaintInput): Promise<Complaint>;
  updateComplaint(id: Id, input: ComplaintInput): Promise<Complaint>;
  startComplaint(id: Id, version: Id): Promise<Complaint>;
  respondComplaint(id: Id, input: { version: Id; justified: boolean | null; response: string }): Promise<Complaint>;
  closeComplaint(id: Id, input: { version: Id; comment?: string | null }): Promise<Complaint>;
  reopenComplaint(id: Id, input: { version: Id; comment: string }): Promise<Complaint>;
  linkComplaint(id: Id, input: { kind: ComplaintLinkKind; number?: string | null; id?: Id | null }): Promise<Complaint>;
  unlinkComplaint(id: Id, kind: ComplaintLinkKind, targetId?: Id | null): Promise<Complaint>;
  raiseComplaintCapa(id: Id): Promise<Complaint>;
  raiseComplaintNcr(id: Id, input: { quantity?: number | null; location?: string | null }): Promise<Complaint>;
  /** Round 3, batch B: a photo, PDF, Office document, e-mail or text file. */
  addComplaintAttachment(id: Id, file: Blob, fileName: string, caption?: string | null): Promise<Complaint>;
  deleteComplaintAttachment(id: Id, attachmentId: Id): Promise<Complaint>;
  /** Inline for images and PDFs (the preview), a download otherwise or with download=true. */
  complaintAttachmentUrl(id: Id, attachmentId: Id, download?: boolean): string;

  // Release 4, batch H (P15): supplier self-inspection (DAFA side, settings and the supplier side)
  getSelfInspections(query?: SelfInspectionQuery): Promise<Paged<SelfInspectionListItem>>;
  exportSelfInspections(query?: SelfInspectionQuery): Promise<FileDownload>;
  getSelfInspection(id: Id): Promise<SelfInspection>;
  createSelfInspection(input: CreateSelfInspectionInput): Promise<SelfInspection>;
  reviewSelfInspection(id: Id, input: { version: Id; decision: SelfInspectionDecision; comment?: string | null }): Promise<SelfInspection>;
  cancelSelfInspection(id: Id, input: { version: Id; comment?: string | null }): Promise<SelfInspection>;
  selfInspectionPhotoUrl(id: Id, photoId: Id): string;
  /** Admin: Settings › Self-inspection. */
  getSelfInspectionSettings(): Promise<SelfInspectionSettings>;
  saveSelfInspectionSettings(input: SelfInspectionSettings): Promise<SelfInspectionSettings>;
  getSupplierSelfInspections(query?: SelfInspectionQuery): Promise<Paged<SelfInspectionListItem>>;
  getSupplierSelfInspection(id: Id): Promise<SelfInspection>;
  answerSelfInspection(id: Id, itemId: string, input: AnswerInput): Promise<SelfInspection>;
  addSelfInspectionPhoto(id: Id, file: Blob, itemId?: string | null): Promise<SelfInspection>;
  deleteSelfInspectionPhoto(id: Id, photoId: Id): Promise<SelfInspection>;
  supplierSelfInspectionPhotoUrl(id: Id, photoId: Id): string;
  submitSelfInspection(id: Id, input: { version: Id; performedBy: string; comment?: string | null }): Promise<SelfInspection>;

  // Release 4, batch H (P12): defect photo gallery (internal: their sites; suppliers: shared inspections)
  getGallery(query?: GalleryQuery): Promise<Paged<GalleryPhoto>>;
  getSupplierGallery(query?: GalleryQuery): Promise<Paged<GalleryPhoto>>;

  // Supplier portal (supplier users only; everything is limited to their own supplier)
  getSupplierSummary(): Promise<SupplierSummary>;
  getSupplierInspections(query?: SupplierInspectionQuery): Promise<Paged<SupplierInspectionSummary>>;
  getSupplierInspection(id: Id): Promise<SupplierInspection>;
  supplierPhotoUrl(id: Id, photoId: Id, annotated?: boolean): string;
  getSupplierDefects(query?: SupplierDefectQuery): Promise<Paged<SupplierDefect>>;
  getSupplierCapas(query?: SupplierCapaQuery): Promise<Paged<SupplierCapaSummary>>;
  getSupplierCapa(id: Id): Promise<SupplierCapa>;
  /** The supplier's reference and response (while the CAPA is open or in progress). */
  respondSupplierCapa(id: Id, input: SupplierCapaUpdateInput): Promise<SupplierCapa>;
  addSupplierCapaAction(id: Id, input: SupplierCapaActionInput): Promise<SupplierCapa>;
  updateSupplierCapaAction(id: Id, actionId: Id, input: SupplierCapaActionInput): Promise<SupplierCapa>;
  completeSupplierCapaAction(id: Id, actionId: Id, input: { done: boolean; note?: string | null }): Promise<SupplierCapa>;
  deleteSupplierCapaAction(id: Id, actionId: Id): Promise<SupplierCapa>;
  /** NCRs DAFA shared with the supplier. */
  getSupplierNcrs(query?: { page?: number; pageSize?: number }): Promise<Paged<SupplierNcr>>;
  getSupplierNcr(id: Id): Promise<SupplierNcr>;

  // User administration (admins)
  getUsers(): Promise<AdminUser[]>;
  createInternalUser(input: CreateInternalUserInput): Promise<AdminUser>;
  inviteSupplierUser(input: InviteSupplierUserInput): Promise<AdminUser>;
  updateUser(id: Id, input: UpdateUserInput): Promise<AdminUser>;
  /** Supplier users: a new invitation (the old link stops working). */
  resendInvitation(id: Id): Promise<AdminUser>;
  setUserActive(id: Id, active: boolean): Promise<AdminUser>;
  /** A deactivated user: name and e-mail become "Former user N" everywhere (cannot be undone). */
  anonymiseUser(id: Id): Promise<AdminUser>;

  // Notifications
  getNotifications(): Promise<NotificationList>;
  markNotificationRead(id: Id): Promise<void>;
  markAllNotificationsRead(): Promise<void>;
  /** In-app and e-mail per notification type that concerns the user. */
  getNotificationPreferences(): Promise<NotificationPreference[]>;
  saveNotificationPreferences(preferences: NotificationPreference[]): Promise<NotificationPreference[]>;

  // System administration
  getAudit(query?: AuditQuery): Promise<Paged<AuditEvent>>;
  /** The actions, entity types and users the audit filters offer. */
  getAuditOptions(): Promise<AuditOptions>;
  /** The filtered audit log as CSV (semicolon, UTF-8 BOM, formula-safe, UTC, max 10,000 rows). */
  exportAudit(query?: AuditQuery): Promise<FileDownload>;

  // Data retention (admins)
  getRetention(): Promise<RetentionOverview>;
  saveRetention(input: RetentionInput): Promise<RetentionOverview>;
  /** Runs the retention now; refused (409) while deletion is switched off. */
  runRetention(): Promise<RetentionRun>;
  /** Inspections past their period whose type says "review, then delete". */
  getRetentionReview(): Promise<RetentionReview>;
  /** Removes the reviewed inspections that are still due; refused (409) while deletion is off. */
  confirmRetentionReview(ids: Id[]): Promise<RetentionRun>;
  getOutbox(): Promise<OutboxMessage[]>;
  runJobs(): Promise<JobResult[]>;

  // Release 4, batch I: e-mail (admins)
  getEmailStatus(): Promise<EmailStatus>;
  /** Sends a test e-mail (empty: to the administrator); in test mode it stays in the outbox. */
  sendTestEmail(to?: string): Promise<EmailTestResult>;
  /** Sends one failed e-mail again; refused (409) in test mode. */
  retryEmail(id: Id): Promise<EmailRetryResult>;
  /** Sends every failed e-mail again; refused (409) in test mode. */
  retryFailedEmails(): Promise<EmailRetryResult>;

  // Reporting API for Power BI (admins)
  getReporting(): Promise<ReportingOverview>;
  createReportingKey(input: ReportingKeyInput): Promise<ReportingKeyCreated>;
  revokeReportingKey(id: Id): Promise<ReportingKey>;
  /** Only revoked or expired keys can be deleted (409 otherwise). */
  deleteReportingKey(id: Id): Promise<void>;

  // AI assistance (off until configured)
  /** DAFA users: whether suggestions are offered. Not for supplier users. */
  getAiStatus(): Promise<AiStatus>;
  suggestDefectTypes(input: DefectSuggestionInput): Promise<DefectSuggestions>;
  suggestRootCause(capaId: Id, notes?: string): Promise<RootCauseSuggestion>;
  /** Records in the audit log that a suggestion was accepted (after the record is saved). */
  recordAiAccepted(input: AiAcceptInput): Promise<void>;
  getAiAdmin(): Promise<AiAdmin>;
  saveAiSettings(input: AiSettingsInput): Promise<AiAdmin>;
  testAi(): Promise<AiTestResult>;
}
