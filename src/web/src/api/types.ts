// Types shared by the HTTP client and the in-browser mock. Mirror the .NET DTOs
// (src/api/Dafa.Quality.Core/Dtos). JSON is camelCase; dates are ISO strings.

export type Id = string;

export type Role = 'Inspector' | 'ProductionUser' | 'QcManager' | 'Admin' | 'Management' | 'Supplier';
export const ALL_ROLES: Role[] = ['Inspector', 'ProductionUser', 'QcManager', 'Admin', 'Management', 'Supplier'];

export type LanguageCode = 'en' | 'da' | 'pl' | 'it';
export const LANGUAGES: { code: LanguageCode; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'da', label: 'Dansk' },
  { code: 'pl', label: 'Polski' },
  { code: 'it', label: 'Italiano' },
];

export type AuthMode = 'Dev' | 'Entra';

export interface Me {
  id: Id;
  name: string;
  email: string;
  initials: string;
  roles: Role[];
  siteIds: Id[];
  seesAllSites: boolean;
  isExternal: boolean;
  /** Supplier users: the supplier whose data they see. */
  supplierId?: Id | null;
  supplierName?: string | null;
  language: LanguageCode;
  /** Light, dark or follow the device (Release 4). */
  theme?: ThemePreference;
  authMode: AuthMode;
}

export type ThemePreference = 'light' | 'dark' | 'system';

/**
 * Global search (Release 4): results grouped by kind, scoped like the registers. Round 3, batch A:
 * items and customers (from the orders the user can see) and NCRs.
 */
export type SearchKind =
  | 'items'
  | 'orders'
  | 'inspections'
  | 'defects'
  | 'ncrs'
  | 'capas'
  | 'complaints'
  | 'selfInspections'
  | 'suppliers'
  | 'customers'
  | 'checklists';

export interface SearchHit {
  id: Id;
  title: string;
  subtitle?: string | null;
  /** Status, severity or order kind as a code. */
  status?: string | null;
  siteCode?: string | null;
  /** Round 3, batch A: items and customers: how many orders they have. */
  orders?: number | null;
  /** Round 3, batch B: customers: how many complaints they have, and the complaints register filtered to them. */
  complaints?: number | null;
  complaintsLink?: string | null;
  /** Where the result opens in the app. */
  link: string;
}

export interface SearchGroup {
  kind: SearchKind;
  /** All matches; `items` holds the first few, or the asked page of the asked kind. */
  total: number;
  page?: number;
  pageSize?: number;
  items: SearchHit[];
}

/** Round 3, batch A: the full results view pages through one kind; the others keep their first few. */
export interface SearchOptions {
  kind?: SearchKind;
  page?: number;
  pageSize?: number;
}

export interface SearchResult {
  q: string;
  groups: SearchGroup[];
}

export interface DevConfig {
  authMode: AuthMode;
  accessCodeRequired: boolean;
  httpsRequired?: boolean;
  /** Entra mode: suppliers sign in with Microsoft Entra External ID. */
  supplierSignIn?: boolean;
}

export interface DevUser {
  id: Id;
  name: string;
  email: string;
  initials: string;
  title: string;
  roles: Role[];
  access: string;
}

export interface Site {
  id: Id;
  code: string;
  name: string;
  legalEntity: string;
  /** Company registration number of the legal entity (Release 4), shown on PDF reports. */
  registrationNumber?: string | null;
  country: string;
  currency: string;
  hourlyRate: number;
  isActive: boolean;
}

export interface AppNotification {
  id: Id;
  createdAt: string;
  kind: string;
  title: string;
  text: string;
  link: string;
  read: boolean;
}

export interface NotificationList {
  unread: number;
  items: AppNotification[];
}

/** One changed field of an audit event. */
export interface AuditChange {
  field: string;
  before: string | null;
  after: string | null;
}

export interface AuditEvent {
  id: Id;
  at: string;
  userId: Id | null;
  userName: string;
  entityType: string;
  entityId: Id | null;
  /** A readable name of the entity while it exists (inspection or CAPA number, user name, ...). */
  entityLabel: string | null;
  /** The entity still exists, so the screen can link to it. */
  entityExists: boolean;
  siteId: Id | null;
  siteCode: string | null;
  action: string;
  text: string;
  /** Before and after values, when they were recorded. */
  changes: AuditChange[];
}

/** Filters of the audit log; dates are UTC days (both included). */
export interface AuditQuery {
  from?: string;
  to?: string;
  userId?: Id;
  action?: string;
  entityType?: string;
  entityId?: Id;
  /** Inspection or CAPA number (also part of one). */
  reference?: string;
  siteId?: Id;
  q?: string;
  page?: number;
  pageSize?: number;
}

export interface AuditOptions {
  actions: string[];
  entityTypes: string[];
  users: { value: string; label: string }[];
}

export type RetentionAction = 'ReviewThenDelete' | 'DeleteAutomatically' | 'Keep';
export const RETENTION_ACTIONS: RetentionAction[] = ['ReviewThenDelete', 'DeleteAutomatically', 'Keep'];

/** Retention periods. Nothing is deleted while `deletionEnabled` is false. */
export interface RetentionSettings {
  deletionEnabled: boolean;
  inspectionYears: number;
  capaYears: number;
  notificationMonths: number;
  outboxDays: number;
  invitationDays: number;
  auditYears: number;
  /** Release 4 batch I: closed customer complaints. */
  complaintYears: number;
  /** Release 4 batch I: reviewed or cancelled supplier self-inspections that no inspection uses. */
  selfInspectionYears: number;
}

export interface RetentionType {
  id: Id;
  name: string;
  isActive: boolean;
  /** Null uses the general inspection period. */
  years: number | null;
  action: RetentionAction;
}

export interface RetentionInput extends RetentionSettings {
  types: { id: Id; years: number | null; action: RetentionAction }[];
}

export interface RetentionCounts {
  inspections: number;
  defects: number;
  photos: number;
  signatures: number;
  files: number;
  capas: number;
  capaActions: number;
  notifications: number;
  outboxMessages: number;
  invitations: number;
  auditEvents: number;
  /** Release 4 (D1): superseded document revisions past 10 years that no inspection uses. */
  documentRevisions: number;
  complaints: number;
  selfInspections: number;
  total: number;
}

export interface RetentionPreview {
  next: RetentionCounts;
  waitingForReview: number;
  heldByCapa: number;
  calculatedAt: string;
}

export interface RetentionOverview {
  settings: RetentionSettings;
  defaults: RetentionSettings;
  types: RetentionType[];
  preview: RetentionPreview;
  lastRunAt: string | null;
  lastRunResult: string | null;
}

export interface RetentionReviewItem {
  id: Id;
  number: string;
  typeName: string;
  siteCode: string;
  itemName: string;
  status: string;
  completedAt: string;
  dueAt: string;
}

export interface RetentionReview {
  total: number;
  items: RetentionReviewItem[];
}

export interface RetentionRun {
  ran: boolean;
  message: string;
  removed: RetentionCounts;
  skipped: number;
}

export interface OutboxMessage {
  id: Id;
  createdAt: string;
  to: string;
  subject: string;
  /** Plain-text body (the fallback for mail clients without HTML). */
  body: string;
  /** HTML alternative, when the e-mail has one. */
  htmlBody?: string | null;
  sentAt: string | null;
  lastError: string | null;
  /** Release 4 batch I: attempts so far and when the next one is due. */
  attempts: number;
  nextAttemptAt: string | null;
  status: OutboxStatus;
}

export type OutboxStatus = 'Sent' | 'Waiting' | 'Retrying' | 'Failed';

export interface JobResult {
  name: string;
  result: string;
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface FileDownload {
  blob: Blob;
  fileName: string;
}

export interface ProblemDetails {
  type?: string;
  title: string;
  status: number;
  detail?: string;
  errors?: Record<string, string[] | string>;
}

export const PROBLEM = {
  stale: 'https://dafa.dk/problems/stale',
} as const;

// Number format of the user's language (lib/displayFormat): en-GB 1,250.5 · da-DK and it-IT 1.250,5 · pl-PL 1 250,5.
export type NumberFormat = 'en-GB' | 'da-DK' | 'it-IT' | 'pl-PL';

// ----- Reference data (T03) -----

/** Admin-maintained text in the four languages (English required). */
export interface Text {
  en: string;
  da?: string | null;
  pl?: string | null;
  it?: string | null;
}

export type Severity = 'Critical' | 'Major' | 'Minor';
export const SEVERITIES: Severity[] = ['Critical', 'Major', 'Minor'];
export type OrderKind = 'Production' | 'Purchase' | 'None';

/** Where master data comes from (Release 4). */
export type MasterDataSource = 'Manual' | 'Sql' | 'PowerBi' | 'Demo';

export interface ProductType {
  id: Id;
  code: string;
  name: Text;
  isActive: boolean;
  sortOrder: number;
  source?: MasterDataSource;
}

export interface InspectionType {
  id: Id;
  code: string;
  name: Text;
  isSystem: boolean;
  requiresApproval: boolean;
  orderKind: OrderKind;
  isActive: boolean;
  sortOrder: number;
}

export interface Supplier {
  id: Id;
  number: string;
  name: string;
  email: string | null;
  country: string | null;
  registrationNumber?: string | null;
  responsibleUserId: Id | null;
  responsibleName: string | null;
  isActive: boolean;
  source?: MasterDataSource;
}

export interface DefectType {
  id: Id;
  categoryId: Id;
  code: string;
  name: Text;
  defaultSeverity: Severity;
  isActive: boolean;
  sortOrder: number;
}

export interface DefectCategory {
  id: Id;
  name: Text;
  isActive: boolean;
  sortOrder: number;
  types: DefectType[];
}

export interface FxRate {
  currency: string;
  rateToDkk: number;
}

export interface UserRef {
  id: Id;
  name: string;
  initials: string;
  roles: Role[];
  siteIds: Id[];
}

export interface Lookups {
  sites: Site[];
  inspectionTypes: InspectionType[];
  productTypes: ProductType[];
  suppliers: Supplier[];
  defectCategories: DefectCategory[];
  fxRates: FxRate[];
  users: UserRef[];
}

export interface ProductTypeInput {
  code: string;
  name: Text;
  isActive: boolean;
  sortOrder: number;
}

export interface InspectionTypeInput {
  code: string;
  name: Text;
  requiresApproval: boolean;
  orderKind: OrderKind;
  isActive: boolean;
  sortOrder: number;
}

export interface SupplierInput {
  number: string;
  name: string;
  email: string | null;
  country: string | null;
  registrationNumber?: string | null;
  responsibleUserId: Id | null;
  isActive: boolean;
}

export interface DefectCategoryInput {
  name: Text;
  isActive: boolean;
  sortOrder: number;
}

export interface DefectTypeInput {
  categoryId: Id;
  code: string;
  name: Text;
  defaultSeverity: Severity;
  isActive: boolean;
  sortOrder: number;
}

export interface SiteInput {
  name: string;
  legalEntity: string;
  registrationNumber?: string | null;
  currency: string;
  hourlyRate: number;
  isActive: boolean;
}

// ----- Orders (T04) -----

export type OrderKindFilter = 'Production' | 'Purchase';

/** A production or purchase order, read from the site's ERP data (never written back). */
export interface Order {
  id: Id;
  siteId: Id;
  siteCode: string;
  kind: OrderKindFilter;
  orderNo: string;
  itemNo: string;
  itemName: string;
  productTypeCode: string | null;
  quantity: number;
  unit: string;
  customerName: string | null;
  supplierNumber: string | null;
  supplierName: string | null;
  /** yyyy-MM-dd */
  plannedStart: string | null;
  plannedEnd: string | null;
  status: string | null;
  syncedAt: string;
}

export interface OrderQuery {
  q?: string;
  siteId?: Id;
  kind?: OrderKindFilter;
  /** Round 3, batch A: the orders of one item (exact item number) or one customer (exact name). */
  itemNo?: string;
  customer?: string;
  page?: number;
  pageSize?: number;
}

/** Round 3, batch A: one order with its inspections, defects, photos, NCRs and complaints (internal users). */
export interface OrderHistory {
  order: Order;
  inspections: InspectionSummary[];
  defects: OrderDefect[];
  ncrs: NcrListItem[];
  complaints: ComplaintListItem[];
  photos: OrderPhoto[];
}

export interface OrderDefect {
  id: Id;
  inspectionId: Id;
  inspectionNumber: string;
  /** In the user's language. */
  defectTypeName: string | null;
  description: string;
  severity: Severity;
  quantity: number;
  disposition: Disposition;
  createdAt: string;
}

export interface OrderPhoto {
  id: Id;
  inspectionId: Id;
  inspectionNumber: string;
  defectId: Id | null;
  caption: string | null;
  annotated: boolean;
  uploadedAt: string;
}

export interface OrderSourceStatus {
  siteId: Id;
  siteCode: string;
  siteName: string;
  /** 'Demo', 'Sql' or 'Not configured'. */
  source: string;
  productionOrders: number;
  purchaseOrders: number;
  lastSyncedAt: string | null;
}

export interface OrderSyncResult {
  summary: string;
  sites: OrderSourceStatus[];
}

// ----- Checklist templates (T05) -----

export type TemplateStatus = 'Draft' | 'Published' | 'Retired';
export type SamplingMethodName = 'None' | 'Fixed' | 'Percent' | 'Hundred' | 'Aql';
export type ItemType =
  | 'PassFail'
  | 'YesNo'
  | 'Measurement'
  | 'Number'
  | 'Counter'
  | 'Rating'
  | 'Scale'
  | 'Slider'
  | 'Text'
  | 'Date'
  | 'Time'
  | 'SingleChoice'
  | 'MultiChoice'
  | 'Signature'
  | 'Info'
  /** Before Release 4 only: such items become information items with "photo required". */
  | 'Photo';
/** The answer types a checklist can use (Photo is gone: every item takes photos). */
export const ITEM_TYPES: ItemType[] = ['PassFail', 'YesNo', 'Measurement', 'Number', 'Counter', 'Rating', 'Scale', 'Slider', 'Text', 'Date', 'Time', 'SingleChoice', 'MultiChoice', 'Signature', 'Info'];

export interface TemplateChoice {
  id: string;
  text: Text;
  isFail: boolean;
}

/** The product type specification a measurement's limits came from (copied at start). */
export interface AppliedSpec {
  productTypeCode: string;
  revision: number;
  characteristic: string;
  criticalToQuality: boolean;
  drawingRef: string | null;
}

export type RuleCondition = 'Fail' | 'Pass' | 'NotApplicable' | 'Choice' | 'Below' | 'Above' | 'Outside';
export const RULE_ROLES = ['QcManager', 'Inspector', 'Management'] as const;

/** Release 4 (P10): when the item's answer meets the condition, the actions apply. */
export interface ItemRule {
  id: string;
  when: RuleCondition;
  choiceIds: string[];
  value: number | null;
  min: number | null;
  max: number | null;
  /** Later items that stay hidden until this rule applies. */
  showItemIds: string[];
  requirePhoto: boolean;
  requireComment: boolean;
  notifyUserIds: Id[];
  notifyRoles: string[];
  /** Later sections skipped while this rule applies. */
  skipSectionIds: string[];
}

export interface TemplateItem {
  id: string;
  type: ItemType;
  text: Text;
  help: Text | null;
  required: boolean;
  photoOnFail: boolean;
  /** A photo is always needed (Release 4). */
  photoRequired?: boolean;
  severity: Severity;
  nominal: number | null;
  min: number | null;
  max: number | null;
  unit: string | null;
  /** Binds a measurement to a characteristic of the product type's specification. */
  specKey?: string | null;
  spec?: AppliedSpec | null;
  /** Rating: number of stars (scaleMax). Scale and slider: the range. */
  scaleMin?: number | null;
  scaleMax?: number | null;
  /** Slider: step size. */
  step?: number | null;
  /** Rating, scale, slider: a value below this fails. */
  passThreshold?: number | null;
  lowLabel?: Text | null;
  highLabel?: Text | null;
  choices: TemplateChoice[];
  /** Points towards the score (Release 4, P13). */
  points?: number;
  rules?: ItemRule[];
  /** Release 4 (D1): "How to check" points to a page of an instruction document. */
  howToCheck?: HowToCheckRef | null;
}

export interface HowToCheckRef {
  documentId: Id;
  page: number;
}

export interface TemplateSection {
  id: string;
  title: Text;
  /** Weight of the section's percentage in the score. */
  weight?: number;
  items: TemplateItem[];
}

export type ResultRule = 'Defects' | 'Score' | 'Both';

export interface TemplateScoring {
  rule: ResultRule;
  passPercent: number | null;
}

export interface TemplateContent {
  sections: TemplateSection[];
  scoring?: TemplateScoring;
}

export interface SamplingSettings {
  method: SamplingMethodName;
  fixedSampleSize: number | null;
  samplePercent: number | null;
  aqlLevel: 'I' | 'II' | 'III';
  aqlTightened: boolean;
  aqlCritical: number | null;
  aqlMajor: number | null;
  aqlMinor: number | null;
}

export interface TemplateSummary {
  id: Id;
  familyId: Id;
  version: number;
  status: TemplateStatus;
  name: string;
  description: string | null;
  inspectionTypeIds: Id[];
  /** Empty = every product type. */
  productTypeIds: Id[];
  sampling: SamplingMethodName;
  itemCount: number;
  createdAt: string;
  publishedAt: string | null;
  publishedByName: string | null;
  /** Inspections made with any version of the checklist (admins; 0 means it can be deleted). */
  inspectionCount?: number;
}

export interface Template extends Omit<TemplateSummary, 'sampling' | 'itemCount'> {
  sampling: SamplingSettings;
  content: TemplateContent;
}

export interface TemplateInput {
  name: string;
  description: string | null;
  inspectionTypeIds: Id[];
  productTypeIds: Id[];
  sampling: SamplingSettings;
  content: TemplateContent;
}

export interface SamplingPlanRow {
  severity: Severity;
  aql: number;
  codeLetter: string;
  sampleSize: number;
  accept: number;
  reject: number;
}

export interface SamplingResult {
  method: SamplingMethodName;
  lotSize: number;
  sampleSize: number | null;
  plans: SamplingPlanRow[];
  /** AQL: Normal, Tightened or Reduced (Release 4, P06). */
  severity?: AqlSeverity | null;
  /** The severity came from the supplier's switching state. */
  switching?: boolean;
}

// ----- Inspections (T07) -----

export type InspectionStatus = 'Draft' | 'InProgress' | 'Submitted' | 'SecondApproval' | 'Returned' | 'Approved' | 'Closed';
export type InspectionResult = 'None' | 'Pass' | 'ConditionalPass' | 'Fail';
export type AnswerOutcome = 'None' | 'Pass' | 'Fail' | 'NotApplicable';
export type Disposition = 'Accept' | 'Rework' | 'Hold' | 'Reject' | 'Scrap' | 'ReturnToSupplier' | 'UseAsIs' | 'Sort';

export interface InspectionSummary {
  id: Id;
  number: string;
  siteId: Id;
  siteCode: string;
  inspectionTypeId: Id;
  orderKind: string;
  orderNo: string;
  itemNo: string;
  itemName: string;
  supplierName: string | null;
  customerName: string | null;
  templateName: string;
  lotSize: number;
  sampleSize: number;
  inspectorId: Id;
  inspectorName: string;
  status: InspectionStatus;
  result: InspectionResult;
  defectCount: number;
  /** Score in percent, for checklists that score (Release 4). */
  score?: number | null;
  /** Release 4 (P01): set on a re-inspection. */
  originalInspectionId?: Id | null;
  originalNumber?: string | null;
  /** Release 4 (P06): the AQL severity when switching applied. */
  samplingSeverity?: AqlSeverity | null;
  createdAt: string;
  submittedAt: string | null;
  approvedAt: string | null;
}

export interface Answer {
  itemId: string;
  outcome: AnswerOutcome;
  numberValue: number | null;
  textValue: string | null;
  choices: string[];
  comment: string | null;
  answeredAt: string;
  answeredByName: string;
}

export interface Defect {
  id: Id;
  inspectionId: Id;
  defectTypeId: Id | null;
  supplierId: Id | null;
  itemId: string | null;
  description: string;
  severity: Severity;
  quantity: number;
  disposition: Disposition;
  hours: number | null;
  hourlyRate: number;
  materialQuantity: number | null;
  materialUnitPrice: number | null;
  materialAmount: number | null;
  currency: string;
  costTotal: number;
  costDkk: number;
  createdAt: string;
  createdByName: string;
}

export interface Photo {
  id: Id;
  itemId: string | null;
  defectId: Id | null;
  caption: string | null;
  annotated: boolean;
  annotationsJson: string | null;
  deviceTakenAt: string | null;
  uploadedAt: string;
  uploadedByName: string;
}

export interface Signature {
  id: Id;
  itemId: string | null;
  name: string;
  signedAt: string;
}

export interface SeverityCount {
  severity: Severity;
  found: number;
  accept: number | null;
  reject: number | null;
}

export interface Inspection {
  id: Id;
  number: string;
  siteId: Id;
  siteCode: string;
  currency: string;
  inspectionTypeId: Id;
  requiresApproval: boolean;
  orderId: Id | null;
  orderKind: string;
  orderNo: string;
  itemNo: string;
  itemName: string;
  productTypeId: Id | null;
  supplierId: Id | null;
  supplierName: string | null;
  customerName: string | null;
  templateId: Id;
  templateName: string;
  templateVersion: number;
  content: TemplateContent;
  sampling: SamplingResult;
  lotSize: number;
  sampleSize: number;
  inspectorId: Id;
  inspectorName: string;
  status: InspectionStatus;
  computedResult: InspectionResult;
  result: InspectionResult;
  overrideComment: string | null;
  comment: string | null;
  returnComment: string | null;
  createdAt: string;
  submittedAt: string | null;
  approvedAt: string | null;
  approvedByName: string | null;
  /** When the approved result was shared with the supplier (null = not shared). */
  sharedWithSupplierAt?: string | null;
  sharedWithSupplierByName?: string | null;
  version: Id;
  answers: Answer[];
  defects: Defect[];
  photos: Photo[];
  signatures: Signature[];
  counts: SeverityCount[];
  /** Why it cannot be submitted yet; empty when it can. */
  missing: string[];
  /** Release 4 (P13): the score, for checklists that score. */
  score?: InspectionScore | null;
  /** Release 4 (P10): what conditional logic hides now (not required, not counted). */
  hiddenItemIds?: string[];
  hiddenSectionIds?: string[];
  /** Visible items that need a photo now, and items a rule asks a comment for. */
  photoRequiredItemIds?: string[];
  commentRequiredItemIds?: string[];
  /** Release 4 (P05): the specification revision the limits came from. */
  specification?: InspectionSpec | null;
  /** Release 4 (P01): the original inspection when this is a re-inspection, and the re-inspections of an original. */
  original?: LinkedInspection | null;
  reinspections?: LinkedInspection[];
  /** Release 4 (P06): severity from the supplier's switching state, and the "discontinue" warning. */
  samplingSeverity?: AqlSeverity | null;
  samplingDiscontinued?: boolean;
  /** Release 4 (P22): why a second approval is needed (Override, Critical, UseAsIs) and the approval steps. */
  secondApprovalReasons?: SecondApprovalReason[];
  approvals?: Approval[];
  ncrs?: LinkedRecord[];
  concessions?: LinkedRecord[];
  /** Release 4 (P15): the accepted supplier self-inspection this incoming inspection used; `status` holds the relief. */
  selfInspection?: LinkedRecord | null;
  /** Release 4 (P18): customer complaints that point at this inspection. */
  complaints?: LinkedRecord[];
  /** Release 4 (D1): instructions that apply, with the inspector's read state. */
  instructions?: InspectionInstruction[];
  can: {
    canEdit: boolean;
    canSubmit: boolean;
    canApprove: boolean;
    canDelete: boolean;
    canShare?: boolean;
    canSecondApprove?: boolean;
    canReinspect?: boolean;
  };
}

// ----- Release 4, batch F: re-inspection, switching, approvals, concessions, NCR -----

export type AqlSeverity = 'Normal' | 'Tightened' | 'Reduced';
export type SecondApprovalReason = 'Override' | 'Critical' | 'UseAsIs';

export interface LinkedInspection {
  id: Id;
  number: string;
  status: InspectionStatus;
  result: InspectionResult;
  createdAt: string;
  approvedAt: string | null;
}

export interface LinkedRecord {
  id: Id;
  number: string;
  status: string;
  defectId: Id | null;
}

export interface Approval {
  /** 1 = first approval, 2 = second approval. */
  level: number;
  decision: 'Approved' | 'Returned' | 'Rejected';
  result: InspectionResult | null;
  userName: string;
  at: string;
  comment: string | null;
}

export interface ApprovalSummary {
  inspections: number;
  secondApprovals: number;
  concessions: number;
  ncrReviews: number;
  /** Release 4 (D1): document revisions waiting for the user's approval. */
  documents?: number;
  total: number;
}

export interface SwitchState {
  id: Id;
  supplierId: Id;
  supplierName: string;
  productTypeId: Id | null;
  productTypeCode: string | null;
  inspectionTypeId: Id;
  severity: AqlSeverity;
  discontinued: boolean;
  switchingScore: number;
  /** Last lots on normal inspection, oldest first: A accepted, R not accepted. */
  recentLots: string;
  tightenedAccepted: number;
  tightenedRejected: number;
  lotCount: number;
  lastLotAt: string | null;
  version: Id;
}

export interface SwitchEvent {
  id: Id;
  stateId: Id;
  at: string;
  kind: 'Lot' | 'Switch' | 'Override';
  inspectionId: Id | null;
  inspectionNumber: string | null;
  accepted: boolean | null;
  severityBefore: AqlSeverity;
  severityAfter: AqlSeverity;
  scoreAfter: number;
  text: string;
  userName: string | null;
}

export interface SupplierSampling {
  states: SwitchState[];
  events: SwitchEvent[];
  canOverride: boolean;
}

export interface SwitchOverrideInput {
  version: Id;
  severity: AqlSeverity;
  reason: string;
}

export interface SwitchingSettings {
  enabledTypeIds: Id[];
  reducedTypeIds: Id[];
  maxGapDays: number;
}

export interface ApprovalRules {
  overrideToBetter: boolean;
  criticalDefect: boolean;
  useAsIs: boolean;
  concession: boolean;
  approverMode: 'Role' | 'Users';
  approverRole: 'QcManager' | 'Admin' | 'Management';
  approverUserIds: Id[];
}

export type BoardRole = 'Quality' | 'Production' | 'Purchasing';

export interface NcrBoard {
  siteId: Id;
  members: { role: BoardRole; userId: Id }[];
}

export interface FlowSettings {
  switching: SwitchingSettings;
  approvals: ApprovalRules;
  boards: NcrBoard[];
}

export type ConcessionStatus = 'Requested' | 'SecondApproval' | 'Approved' | 'Rejected' | 'Withdrawn';

export interface ConcessionQuery {
  q?: string;
  siteId?: Id;
  status?: string;
  supplierId?: Id;
  inspectionId?: Id;
  ncrId?: Id;
  waitingForMe?: boolean;
  page?: number;
  pageSize?: number;
}

export interface ConcessionListItem {
  id: Id;
  number: string;
  siteId: Id;
  siteCode: string;
  itemNo: string;
  itemName: string;
  lotNo: string;
  quantity: number;
  unit: string;
  deviation: string;
  supplierName: string | null;
  status: ConcessionStatus;
  validUntil: string | null;
  expired: boolean;
  customerApprovalNeeded: boolean;
  requestedByName: string;
  createdAt: string;
}

export interface Concession {
  id: Id;
  number: string;
  siteId: Id;
  siteCode: string;
  inspectionId: Id | null;
  inspectionNumber: string | null;
  defectId: Id | null;
  defectDescription: string | null;
  ncrId: Id | null;
  ncrNumber: string | null;
  supplierId: Id | null;
  supplierName: string | null;
  itemNo: string;
  itemName: string;
  lotNo: string;
  quantity: number;
  unit: string;
  deviation: string;
  reason: string;
  validUntil: string | null;
  validQuantity: number | null;
  expired: boolean;
  customerApprovalNeeded: boolean;
  customerReference: string | null;
  status: ConcessionStatus;
  decisionComment: string | null;
  requestedByName: string;
  createdAt: string;
  decidedAt: string | null;
  secondApprovalNeeded: boolean;
  approvals: Approval[];
  history: CapaHistoryEntry[];
  version: Id;
  can: { canApprove: boolean; canSecondApprove: boolean; canWithdraw: boolean };
}

export interface CreateConcessionInput {
  inspectionId?: Id | null;
  defectId?: Id | null;
  ncrId?: Id | null;
  siteId?: Id | null;
  supplierId?: Id | null;
  itemNo?: string | null;
  itemName?: string | null;
  lotNo?: string | null;
  quantity: number;
  unit?: string | null;
  deviation: string;
  reason: string;
  validUntil?: string | null;
  validQuantity?: number | null;
  customerApprovalNeeded: boolean;
  customerReference?: string | null;
}

export interface ConcessionDecisionInput {
  version: Id;
  decision: 'Approve' | 'Reject';
  comment?: string | null;
}

export type NcrStatus = 'Open' | 'InReview' | 'Decided' | 'Closed';
/** What an NCR can decide (and a board member recommend). */
export type NcrDisposition = 'UseAsIs' | 'Rework' | 'Scrap' | 'ReturnToSupplier' | 'Sort';

export interface NcrQuery {
  q?: string;
  siteId?: Id;
  status?: string;
  supplierId?: Id;
  inspectionId?: Id;
  defectId?: Id;
  /** Round 3, batch B: dashboard drill-down. */
  defectTypeId?: Id;
  itemNo?: string;
  /** Raised from / to (yyyy-MM-dd, UTC days). */
  from?: string;
  to?: string;
  disposition?: string;
  reviewByMe?: boolean;
  page?: number;
  pageSize?: number;
}

export interface NcrListItem {
  id: Id;
  number: string;
  siteId: Id;
  siteCode: string;
  itemNo: string;
  itemName: string;
  orderNo: string;
  quantity: number;
  unit: string;
  location: string;
  heldSince: string;
  daysHeld: number;
  description: string;
  supplierName: string | null;
  status: NcrStatus;
  disposition: NcrDisposition | null;
  reviewers: number;
  recommendations: number;
  waitingForMe: boolean;
  sharedWithSupplier: boolean;
  createdAt: string;
}

export interface NcrReview {
  id: Id;
  role: BoardRole;
  userId: Id;
  userName: string;
  recommendation: NcrDisposition | null;
  comment: string | null;
  respondedAt: string | null;
}

export interface Ncr {
  id: Id;
  number: string;
  siteId: Id;
  siteCode: string;
  inspectionId: Id | null;
  inspectionNumber: string | null;
  defectId: Id | null;
  defectDescription: string | null;
  defectSeverity: Severity | null;
  defectCost: number | null;
  currency: string | null;
  supplierId: Id | null;
  supplierName: string | null;
  orderNo: string;
  itemNo: string;
  itemName: string;
  quantity: number;
  unit: string;
  location: string;
  heldSince: string;
  daysHeld: number;
  description: string;
  status: NcrStatus;
  disposition: NcrDisposition | null;
  decisionComment: string | null;
  decidedAt: string | null;
  decidedByName: string | null;
  concessionId: Id | null;
  concessionNumber: string | null;
  concessionStatus: ConcessionStatus | null;
  capaId: Id | null;
  capaNumber: string | null;
  reinspectionId: Id | null;
  reinspectionNumber: string | null;
  reinspectionStatus: InspectionStatus | null;
  reinspectionResult: InspectionResult | null;
  closureComment: string | null;
  closedAt: string | null;
  sharedWithSupplierAt: string | null;
  createdByName: string;
  createdAt: string;
  reviews: NcrReview[];
  history: CapaHistoryEntry[];
  version: Id;
  can: {
    canEdit: boolean;
    canStartReview: boolean;
    canRecommend: boolean;
    canDecide: boolean;
    canClose: boolean;
    canShare: boolean;
    canRaiseCapa: boolean;
    canRequestConcession: boolean;
    canReinspect: boolean;
  };
}

export interface CreateNcrInput {
  defectId?: Id | null;
  siteId?: Id | null;
  inspectionId?: Id | null;
  supplierId?: Id | null;
  orderNo?: string | null;
  itemNo?: string | null;
  itemName?: string | null;
  quantity?: number | null;
  unit?: string | null;
  location: string;
  heldSince?: string | null;
  description?: string | null;
}

export interface UpdateNcrInput {
  version: Id;
  quantity: number;
  unit?: string | null;
  location: string;
  heldSince: string;
  description: string;
}

export interface SupplierNcr {
  id: Id;
  number: string;
  siteCode: string;
  inspectionNumber: string | null;
  orderNo: string;
  itemNo: string;
  itemName: string;
  quantity: number;
  unit: string;
  heldSince: string;
  description: string;
  status: NcrStatus;
  disposition: NcrDisposition | null;
  decidedAt: string | null;
  sharedAt: string;
}

export interface SectionScore {
  sectionId: string;
  earned: number;
  possible: number;
  percent: number;
  weight: number;
}

export interface InspectionScore {
  percent: number;
  passPercent: number | null;
  passed: boolean;
  rule: ResultRule;
  sections: SectionScore[];
}

export interface InspectionSpec {
  productTypeCode: string;
  revision: number;
  revisionDate: string | null;
  copiedAt: string;
}

// ----- Specifications per product type (Release 4, P05) -----

export interface SpecCharacteristic {
  key: string;
  name: string;
  nominal: number | null;
  lower: number | null;
  upper: number | null;
  unit: string | null;
  criticalToQuality: boolean;
  drawingRef: string | null;
}

export interface ProductSpecifications {
  productTypeId: Id;
  productTypeCode: string;
  revision: number;
  updatedAt: string | null;
  updatedByName: string | null;
  characteristics: SpecCharacteristic[];
}

export interface ProductSpecificationsInput {
  revision: number;
  characteristics: SpecCharacteristic[];
}

export interface SpecKey {
  key: string;
  name: string;
  unit: string | null;
  productTypeCodes: string[];
}

export interface InspectionQuery {
  q?: string;
  siteId?: Id;
  inspectionTypeId?: Id;
  /** Comma-separated statuses. */
  status?: string;
  result?: InspectionResult;
  mine?: boolean;
  /** The inspection's supplier. */
  supplierId?: Id;
  productTypeId?: Id;
  inspectorId?: Id;
  from?: string;
  to?: string;
  /** What from/to compare with: started (default) or 'completed' (approved inspections by approval time, as on the dashboards). */
  dateBasis?: DateBasis;
  /** Release 4 (P01): 'only' re-inspections, 'exclude' originals only. */
  reinspection?: 'only' | 'exclude';
  originalInspectionId?: Id;
  /** Release 4 (P22): inspections waiting for a second approval the user may give. */
  secondApprovalForMe?: boolean;
  /** Round 3, batch A: the inspections of one order (linked to it, or typed in with its number at its site). */
  orderId?: Id;
  page?: number;
  pageSize?: number;
}

export type DateBasis = 'completed';

export interface CreateInspectionInput {
  inspectionTypeId: Id;
  templateId: Id;
  orderId: Id | null;
  siteId?: Id | null;
  orderNo?: string | null;
  itemNo?: string | null;
  itemName?: string | null;
  supplierId?: Id | null;
  customerName?: string | null;
  lotSize?: number | null;
}

export interface AnswerInput {
  outcome?: AnswerOutcome | null;
  numberValue?: number | null;
  textValue?: string | null;
  choices?: string[] | null;
  comment?: string | null;
}

// ----- Photos and signatures (T09) -----

export interface PhotoUploadInput {
  itemId?: string | null;
  defectId?: Id | null;
  caption?: string | null;
  /** ISO time on the device when the photo was taken. */
  deviceTakenAt?: string | null;
}

export interface SignatureInput {
  itemId?: string | null;
  name?: string | null;
  /** `data:image/png;base64,...` */
  imageDataUrl: string;
}

// ----- Defects (T10) -----

export const DISPOSITIONS: Disposition[] = ['Hold', 'Accept', 'Rework', 'Sort', 'UseAsIs', 'Reject', 'Scrap', 'ReturnToSupplier'];

export interface DefectInput {
  defectTypeId?: Id | null;
  itemId?: string | null;
  description?: string | null;
  severity?: Severity | null;
  quantity?: number | null;
  disposition?: Disposition | null;
  hours?: number | null;
  materialQuantity?: number | null;
  materialUnitPrice?: number | null;
  materialAmount?: number | null;
  supplierId?: Id | null;
}

export interface DefectQuery {
  q?: string;
  siteId?: Id;
  severity?: Severity;
  disposition?: Disposition;
  defectTypeId?: Id;
  defectCategoryId?: Id;
  supplierId?: Id;
  /** Of the defect's inspection. */
  inspectionTypeId?: Id;
  productTypeId?: Id;
  from?: string;
  to?: string;
  /** Logged date (default) or 'completed': approval of the defect's inspection, as on the dashboards. */
  dateBasis?: DateBasis;
  page?: number;
  pageSize?: number;
}

export interface DefectListItem {
  id: Id;
  inspectionId: Id;
  inspectionNumber: string;
  inspectionStatus: InspectionStatus;
  siteId: Id;
  siteCode: string;
  orderNo: string;
  itemNo: string;
  itemName: string;
  defectTypeId: Id | null;
  supplierId: Id | null;
  supplierName: string | null;
  description: string;
  severity: Severity;
  quantity: number;
  disposition: Disposition;
  currency: string;
  costTotal: number;
  costDkk: number;
  photoCount: number;
  createdAt: string;
  createdByName: string;
}

export interface DefectPage extends Paged<DefectListItem> {
  totalQuantity: number;
  totalCostDkk: number;
}

// ----- Dashboards (T14) -----

/** Filters of the quality dashboard: whole UTC days (yyyy-MM-dd), both inclusive. */
export interface DashboardQuery {
  from?: string;
  to?: string;
  siteId?: Id;
  inspectionTypeId?: Id;
  /** The inspection's product type. */
  productTypeId?: Id;
  /** Inspections: the inspection's supplier; defects: the supplier the defect is put on; CAPAs: the CAPA's supplier. */
  supplierId?: Id;
  /** Round 3, batch B: the customer (customer list id). */
  customerId?: Id;
  /** Round 3, batch B: exact item number. */
  itemNo?: string;
}

/** Tables of the quality dashboard that export to CSV on their own. */
export type QualityExportTable = 'summary' | 'pareto' | 'severity' | 'results' | 'workload';

/** Headline KPIs of completed inspections; rates in % with one decimal, null without data (docs/DECISIONS.md). */
export interface KpiSet {
  completed: number;
  passed: number;
  firstPass: number;
  unitsInspected: number;
  defectQuantity: number;
  passRate: number | null;
  firstPassYield: number | null;
  defectsPer100: number | null;
  avgLeadTimeHours: number | null;
  avgApprovalWaitHours: number | null;
}

export interface OpenWorkload {
  inProgress: number;
  waitingApproval: number;
  returned: number;
  total: number;
}

export interface TrendPoint {
  /** yyyy-MM */
  month: string;
  kpis: KpiSet;
}

export interface ParetoRow {
  defectTypeId: Id | null;
  code: string | null;
  name: Text | null;
  isOther: boolean;
  count: number;
  quantity: number;
  percent: number;
  cumulativePercent: number;
}

export interface SeverityRow {
  severity: Severity;
  count: number;
  quantity: number;
}

export interface SiteKpi {
  siteId: Id;
  siteCode: string;
  siteName: string;
  kpis: KpiSet;
  open: OpenWorkload;
}

export interface InspectorWorkload {
  userId: Id;
  name: string;
  inProgress: number;
  waitingApproval: number;
  returned: number;
  completed: number;
}

export interface QualityDashboard {
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
  current: KpiSet;
  previous: KpiSet;
  open: OpenWorkload;
  trend: TrendPoint[];
  pareto: ParetoRow[];
  severity: SeverityRow[];
  results: { pass: number; conditionalPass: number; fail: number };
  sites: SiteKpi[];
  inspectors: InspectorWorkload[];
  capas: CapaStats;
  /** Release 4 (P13): average score of the scored inspections. */
  score?: ScoreKpi;
  /** Release 4 (P01): re-inspections completed in the period (not in the KPIs above). */
  reinspections?: { completed: number; passed: number; passRate: number | null };
}

// ----- Round 3, batch B: complaints and NCRs on the dashboards -----

export interface RecordKpis {
  /** Complaints received / NCRs raised in the period. */
  opened: number;
  previousOpened: number;
  closed: number;
  previousClosed: number;
  /** Not closed now. */
  open: number;
  /** Complaints: unanswered past the response date. NCRs: open for more than 30 days. */
  overdue: number;
  avgDaysToClose: number | null;
  /** Complaints only. */
  justifiedRate: number | null;
}

export interface RecordAgeRow {
  status: string;
  days0To30: number;
  days31To90: number;
  over90: number;
  total: number;
}

export interface RecordGroup {
  /** Customer, supplier, category or defect type; null for none, not linked and other. */
  id: Id | null;
  code: string | null;
  name: string | null;
  text: Text | null;
  isOther: boolean;
  count: number;
  open: number;
}

export interface RecordMonth {
  month: string;
  opened: number;
  closed: number;
}

export interface RecordsDashboard {
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
  complaints: {
    kpis: RecordKpis;
    openByStatus: RecordAgeRow[];
    byCustomer: RecordGroup[];
    bySupplier: RecordGroup[];
    byCategory: RecordGroup[];
    trend: RecordMonth[];
  };
  ncrs: {
    kpis: RecordKpis;
    openByStatus: RecordAgeRow[];
    bySupplier: RecordGroup[];
    byDefectType: RecordGroup[];
    trend: RecordMonth[];
  };
}

export interface DashboardItem {
  number: string;
  name: string;
}

export interface ScoreKpi {
  scored: number;
  average: number | null;
  previousScored: number;
  previousAverage: number | null;
}

/** CAPA counts now (open = not closed) and closures in the period. */
export interface CapaStats {
  open: number;
  overdue: number;
  verification: number;
  closedInPeriod: number;
  avgDaysToClose: number | null;
}

// ----- Cost of poor quality and supplier scorecard (T18) -----

/** Cost of poor quality of a set of defects, in the dashboard currency. */
export interface CopqSet {
  defects: number;
  quantity: number;
  hours: number;
  labour: number;
  material: number;
  total: number;
}

export interface CopqRow {
  /** Site, category, defect type, supplier or product type; null for "none" and "other". */
  id: Id | null;
  /** Site code, defect type code, supplier number, product type code or disposition. */
  code: string | null;
  name: Text | null;
  isOther: boolean;
  copq: CopqSet;
  percent: number;
  cumulativePercent: number;
}

export interface CopqDashboard {
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
  /** The site's currency when one site is chosen, else DKK. */
  currency: string;
  current: CopqSet;
  previous: CopqSet;
  inspections: number;
  costPerInspection: number | null;
  previousCostPerInspection: number | null;
  trend: { month: string; copq: CopqSet }[];
  sites: CopqRow[];
  categories: CopqRow[];
  typesByCost: CopqRow[];
  typesByQuantity: CopqRow[];
  dispositions: CopqRow[];
  suppliers: CopqRow[];
  productTypes: CopqRow[];
}

export type SupplierRating = 'A' | 'B' | 'C' | 'D';

export interface SupplierScore {
  supplierId: Id;
  number: string;
  name: string;
  kpis: KpiSet;
  /** Defect records put on the supplier, by severity. */
  critical: number;
  major: number;
  minor: number;
  defectQuantity: number;
  copq: number;
  openCapas: number;
  overdueCapas: number;
  /** Round 3, batch B: NCRs raised and complaints received in the period (not in the score). */
  ncrs: number;
  complaints: number;
  /** 0–100; null without completed inspections. */
  score: number | null;
  rating: SupplierRating | null;
  /** Release 4 (P15): self-inspections reviewed in the period, apart from the score; null when none. */
  selfInspections?: SelfInspectionScore | null;
}

export interface SupplierScorecard {
  from: string;
  to: string;
  currency: string;
  suppliers: SupplierScore[];
}

export interface SupplierDetail {
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
  currency: string;
  current: SupplierScore;
  previous: KpiSet;
  previousCopq: number;
  trend: { month: string; kpis: KpiSet; defectQuantity: number; copq: number }[];
  topDefects: ParetoRow[];
}

// ----- CAPA (T16) -----

export type CapaStatus = 'Open' | 'InProgress' | 'Verification' | 'Closed';
export const CAPA_STATUSES: CapaStatus[] = ['Open', 'InProgress', 'Verification', 'Closed'];
export type CapaActionKind = 'Containment' | 'Corrective' | 'Preventive';
export const CAPA_ACTION_KINDS: CapaActionKind[] = ['Containment', 'Corrective', 'Preventive'];

export interface CapaListItem {
  id: Id;
  /** CAPA-YYYY-NNNNN */
  number: string;
  title: string;
  siteId: Id;
  siteCode: string;
  status: CapaStatus;
  severity: Severity;
  ownerId: Id;
  ownerName: string;
  /** yyyy-MM-dd */
  dueDate: string;
  /** Not closed and the due date (UTC day) has passed. */
  overdue: boolean;
  inspectionId: Id | null;
  inspectionNumber: string | null;
  defectId: Id | null;
  supplierId: Id | null;
  supplierName: string | null;
  supplierEscalated: boolean;
  actionsTotal: number;
  actionsOpen: number;
  createdAt: string;
  closedAt: string | null;
}

export interface CapaAction {
  id: Id;
  kind: CapaActionKind;
  description: string;
  ownerId: Id;
  ownerName: string;
  /** yyyy-MM-dd */
  dueDate: string;
  done: boolean;
  overdue: boolean;
  completedAt: string | null;
  completedByName: string | null;
  completionNote: string | null;
  createdAt: string;
}

export interface CapaPermissions {
  /** Title, problem, root cause, severity, supplier fields. */
  canEdit: boolean;
  /** Owner and due date (QC manager of the site or admin). */
  canAssign: boolean;
  /** Add, change and remove actions. */
  canEditActions: boolean;
  canStart: boolean;
  /** Send to verification (needs root cause, a corrective/preventive action, all actions done). */
  canSubmit: boolean;
  /** Close as effective or send back (QC manager of the site or admin). */
  canVerify: boolean;
  canDelete: boolean;
  /** Release 4 (P07): switch the 8D report on (owner or QC manager, open or in progress). */
  canStartEightD?: boolean;
  /** Switch it off again (QC manager, while no discipline is done). */
  canStopEightD?: boolean;
}

export interface CapaHistoryEntry {
  at: string;
  userName: string;
  action: string;
  text: string;
}

export interface Capa {
  id: Id;
  number: string;
  siteId: Id;
  siteCode: string;
  inspectionId: Id | null;
  inspectionNumber: string | null;
  defectId: Id | null;
  defectDescription: string | null;
  supplierId: Id | null;
  supplierName: string | null;
  title: string;
  problem: string;
  rootCause: string | null;
  severity: Severity;
  ownerId: Id;
  ownerName: string;
  dueDate: string;
  overdue: boolean;
  status: CapaStatus;
  supplierEscalated: boolean;
  supplierEscalatedAt: string | null;
  supplierReference: string | null;
  /** The supplier's answer (written in the supplier view). */
  supplierResponse?: string | null;
  supplierRespondedAt?: string | null;
  /** The owner's note when sending to verification. */
  verificationNote: string | null;
  /** Why verification sent it back (last time). */
  returnComment: string | null;
  /** The QC manager's verification of effectiveness. */
  closureComment: string | null;
  createdAt: string;
  createdByName: string;
  startedAt: string | null;
  submittedAt: string | null;
  closedAt: string | null;
  closedByName: string | null;
  updatedAt: string;
  /** Concurrency token: send it back with updates and status changes (409 when stale). */
  version: Id;
  /** Containment, then corrective, then preventive; oldest first within each. */
  actions: CapaAction[];
  /** Audit trail, newest first. */
  history: CapaHistoryEntry[];
  /** Release 4 (P07): the CAPA is worked as an 8D report. */
  eightD?: boolean;
  /** D1 … D8 when `eightD` is on. */
  disciplines?: CapaDiscipline[];
  can: CapaPermissions;
}

export interface CapaQuery {
  q?: string;
  siteId?: Id;
  /** One status or several separated by commas. */
  status?: string;
  ownerId?: Id;
  /** CAPAs the user owns or has an open action in. */
  mine?: boolean;
  overdue?: boolean;
  severity?: Severity;
  supplierId?: Id;
  inspectionId?: Id;
  defectId?: Id;
  /** Created from/to, yyyy-MM-dd (UTC days, inclusive). */
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

/**
 * Raise a CAPA (QC managers and admins). From a defect: site, inspection, supplier, severity and
 * default title/problem come from it. From an inspection: site and supplier. Otherwise `siteId`.
 * Owner defaults to the creator, due date to 30 days ahead.
 */
export interface CreateCapaInput {
  defectId?: Id | null;
  inspectionId?: Id | null;
  siteId?: Id | null;
  title?: string | null;
  problem?: string | null;
  severity?: Severity | null;
  ownerId?: Id | null;
  dueDate?: string | null;
  supplierId?: Id | null;
}

/**
 * Full update. `ownerId`/`dueDate` null keep the current value (changing them needs `can.canAssign`);
 * `supplierId` null removes the supplier.
 */
export interface UpdateCapaInput {
  version: Id;
  title: string;
  problem: string;
  rootCause: string | null;
  severity: Severity;
  ownerId?: Id | null;
  dueDate?: string | null;
  supplierId: Id | null;
  supplierEscalated: boolean;
  supplierReference: string | null;
}

/** New action: owner defaults to the CAPA owner, due date to the CAPA's due date, kind to Corrective. */
export interface CapaActionInput {
  kind?: CapaActionKind | null;
  description: string;
  ownerId?: Id | null;
  dueDate?: string | null;
}

export interface CapaTransitionInput {
  version: Id;
  /** Optional on submit; required on close (verification of effectiveness) and return. */
  comment?: string | null;
}

export interface SupplierEscalationText {
  text: Text;
}

// ----- User administration and supplier access (T19) -----

export type InvitationState = 'None' | 'Pending' | 'Expired' | 'Accepted';

export interface AdminUser {
  id: Id;
  name: string;
  email: string;
  initials: string;
  jobTitle: string | null;
  roles: Role[];
  siteIds: Id[];
  isActive: boolean;
  isExternal: boolean;
  supplierId: Id | null;
  supplierName: string | null;
  language: LanguageCode;
  lastSignInAt: string | null;
  createdAt: string;
  /** Roles and sites come from Entra groups at each sign-in and cannot be changed here. */
  rolesFromDirectory: boolean;
  /** Supplier users only. */
  invitation: InvitationState;
  invitedAt: string | null;
  invitationExpiresAt: string | null;
  /** Name and e-mail were replaced by "Former user N" (cannot be undone). */
  anonymised: boolean;
  anonymisedAt: string | null;
}

export interface CreateInternalUserInput {
  name: string;
  email: string;
  jobTitle?: string | null;
  roles: Role[];
  siteIds: Id[];
  language?: LanguageCode | null;
}

export interface InviteSupplierUserInput {
  name: string;
  email: string;
  supplierId: Id | null;
  language?: LanguageCode | null;
}

/** Fields left out are not changed. Roles and sites apply to internal users only. */
export interface UpdateUserInput {
  name?: string | null;
  jobTitle?: string | null;
  roles?: Role[] | null;
  siteIds?: Id[] | null;
  language?: LanguageCode | null;
  supplierId?: Id | null;
}

/** What the invitation screen may show. Unknown, used and expired links all give `valid: false`. */
export interface InvitationInfo {
  valid: boolean;
  name: string | null;
  email: string | null;
  supplierName: string | null;
  language: LanguageCode | null;
}

export interface SupplierSummary {
  supplierName: string;
  openCapas: number;
  /** Open or in progress and not answered yet. */
  capasToAnswer: number;
  openActions: number;
  /** Shared in the last 90 days. */
  inspectionsShared: number;
  inspectionsFailed: number;
}

export interface SupplierInspectionSummary {
  id: Id;
  number: string;
  siteName: string;
  inspectionTypeName: string;
  orderNo: string;
  itemNo: string;
  itemName: string;
  lotSize: number;
  sampleSize: number;
  status: InspectionStatus;
  result: InspectionResult;
  defectCount: number;
  submittedAt: string | null;
  approvedAt: string | null;
  sharedAt: string;
}

export interface SupplierAnswer {
  itemId: string;
  outcome: AnswerOutcome;
  numberValue: number | null;
  textValue: string | null;
  choices: string[];
  comment: string | null;
}

export interface SupplierDefect {
  id: Id;
  inspectionId: Id;
  inspectionNumber: string;
  orderNo: string;
  itemNo: string;
  itemName: string;
  itemId: string | null;
  defectTypeName: string;
  description: string;
  severity: Severity;
  quantity: number;
  disposition: Disposition;
  createdAt: string;
}

export interface SupplierPhoto {
  id: Id;
  itemId: string | null;
  defectId: Id | null;
  caption: string | null;
  annotated: boolean;
  uploadedAt: string;
}

export interface SupplierCapaSummary {
  id: Id;
  number: string;
  title: string;
  siteName: string;
  status: CapaStatus;
  severity: Severity;
  dueDate: string;
  overdue: boolean;
  escalatedAt: string | null;
  supplierReference: string | null;
  answered: boolean;
  inspectionNumber: string | null;
  actionsTotal: number;
  actionsOpen: number;
}

export interface SupplierInspection {
  id: Id;
  number: string;
  siteName: string;
  inspectionTypeName: string;
  orderKind: string;
  orderNo: string;
  itemNo: string;
  itemName: string;
  templateName: string;
  content: TemplateContent;
  lotSize: number;
  sampleSize: number;
  status: InspectionStatus;
  result: InspectionResult;
  submittedAt: string | null;
  approvedAt: string | null;
  sharedAt: string;
  answers: SupplierAnswer[];
  defects: SupplierDefect[];
  photos: SupplierPhoto[];
  counts: SeverityCount[];
  capas: SupplierCapaSummary[];
  /** Release 4: the score, and the items conditional logic left out. */
  score?: InspectionScore | null;
  hiddenItemIds?: string[];
}

export interface SupplierCapaAction {
  id: Id;
  kind: CapaActionKind;
  description: string;
  /** Empty for DAFA's actions (names of DAFA staff stay internal). */
  ownerName: string;
  dueDate: string;
  done: boolean;
  overdue: boolean;
  completedAt: string | null;
  completionNote: string | null;
  /** Owned by a user of the reader's supplier: they may change and complete it. */
  mine: boolean;
}

export interface SupplierCapa {
  id: Id;
  number: string;
  title: string;
  problem: string;
  rootCause: string | null;
  siteName: string;
  status: CapaStatus;
  severity: Severity;
  dueDate: string;
  overdue: boolean;
  contactName: string;
  contactEmail: string;
  /** Set only when that inspection is shared with the supplier. */
  inspectionId: Id | null;
  inspectionNumber: string | null;
  defectDescription: string | null;
  escalatedAt: string | null;
  supplierReference: string | null;
  supplierResponse: string | null;
  supplierRespondedAt: string | null;
  closedAt: string | null;
  version: Id;
  actions: SupplierCapaAction[];
  can: { canRespond: boolean; canEditActions: boolean };
}

export interface SupplierInspectionQuery {
  q?: string;
  result?: InspectionResult;
  page?: number;
  pageSize?: number;
}

export interface SupplierDefectQuery {
  q?: string;
  severity?: Severity;
  page?: number;
  pageSize?: number;
}

export interface SupplierCapaQuery {
  /** Comma-separated statuses. */
  status?: string;
  /** Text in the number or title. */
  q?: string;
  page?: number;
  pageSize?: number;
}

export interface SupplierCapaUpdateInput {
  version: Id;
  supplierReference: string | null;
  supplierResponse: string | null;
}

export interface SupplierCapaActionInput {
  kind?: CapaActionKind | null;
  description: string;
  dueDate?: string | null;
}

// ----- Release 4, batch B: settings, master data and sync -----

/** Logo and upload limit (anonymous, also on the sign-in page). */
export interface Branding {
  hasLogo: boolean;
  hasDarkLogo: boolean;
  logoVersion: string | null;
  maxUploadMb: number;
}

export interface LogoInfo {
  contentType: string;
  size: number;
  uploadedAt: string;
  /** SVG logos: whether a PNG copy for PDF reports is stored. */
  hasReportImage: boolean;
}

export interface NotificationAdminSettings {
  failedToSiteManagers: boolean;
  failedExtraUserIds: Id[];
  overdueToSiteManagers: boolean;
  overdueExtraUserIds: Id[];
}

export interface GeneralSettings {
  maxUploadMb: number;
  maxUploadCeilingMb: number;
  logo: LogoInfo | null;
  darkLogo: LogoInfo | null;
  notifications: NotificationAdminSettings;
}

export type LogoVariant = 'light' | 'dark';

/** A notification type on My settings (only the ones that concern the user are listed). */
export type NotificationType =
  | 'approvalWaiting'
  | 'inspectionFailed'
  | 'inspectionReturned'
  | 'inspectionApproved'
  | 'checklistAlert'
  | 'capaAssigned'
  | 'capaActionAssigned'
  | 'capaDue'
  | 'capaOverdue'
  | 'capaVerification'
  | 'capaReturned'
  | 'capaClosed'
  | 'capaSupplierUpdate'
  | 'inspectionShared'
  | 'capaEscalated'
  | 'secondApproval'
  | 'concessionWaiting'
  | 'concessionDecided'
  | 'ncrReview'
  | 'ncrDecided'
  | 'documentApproval'
  | 'documentDecided'
  | 'documentRead'
  | 'documentReview'
  | 'complaintNew'
  | 'complaintAssigned'
  | 'selfInspectionSubmitted'
  | 'selfInspectionAssigned'
  | 'selfInspectionReviewed';

export interface NotificationPreference {
  type: NotificationType;
  inApp: boolean;
  email: boolean;
}

export interface Item {
  id: Id;
  number: string;
  name: string;
  productTypeCode: string | null;
  unit: string;
  isActive: boolean;
  source: MasterDataSource;
  syncedAt: string | null;
}

export interface ItemQuery {
  q?: string;
  productTypeCode?: string;
  active?: boolean;
  page?: number;
  pageSize?: number;
}

export interface ItemInput {
  number: string;
  name: string;
  productTypeCode: string | null;
  unit: string;
  isActive: boolean;
}

export type SyncSource = 'None' | 'Sql' | 'PowerBi';
export type MasterDataEntity = 'Items' | 'ProductTypes' | 'Suppliers' | 'Customers';

export interface PowerBiSettings {
  tenantId: string;
  clientId: string;
  workspaceId: string;
  datasetId: string;
  itemsQuery: string;
  productTypesQuery: string;
  suppliersQuery: string;
  customersQuery: string;
  /** The secret itself is never sent; only whether the server has it. */
  clientSecretConfigured: boolean;
  clientSecretSetting: string;
}

export type PowerBiSettingsInput = Omit<PowerBiSettings, 'clientSecretConfigured' | 'clientSecretSetting'>;

export interface MasterDataStatus {
  entity: MasterDataEntity;
  source: SyncSource;
  notConfigured: string | null;
  lastRunAt: string | null;
  ok: boolean | null;
  lastSource: SyncSource | null;
  read: number;
  added: number;
  updated: number;
  deactivated: number;
  skipped: number;
  /** Customers: complaints linked by name after the run. */
  linked?: number;
  error: string | null;
  nextRunAt: string | null;
}

export interface MasterDataSync {
  items: SyncSource;
  productTypes: SyncSource;
  suppliers: SyncSource;
  customers: SyncSource;
  scheduleHours: number;
  scheduleChoices: number[];
  powerBi: PowerBiSettings;
  sql: {
    connectionConfigured: boolean;
    itemsQuery: boolean;
    productTypesQuery: boolean;
    suppliersQuery: boolean;
    /** Round 3, batch B: a group-wide or per-site customer query exists. */
    customersQuery: boolean;
    /** Site codes with their own customer query. */
    customerSites: string[];
  };
  status: MasterDataStatus[];
}

export interface MasterDataSyncInput {
  items: SyncSource;
  productTypes: SyncSource;
  suppliers: SyncSource;
  customers: SyncSource;
  scheduleHours: number;
}

/** Round 3, batch B: a customer of a site's ERP (read only). */
export interface Customer {
  id: Id;
  siteId: Id;
  siteCode: string;
  /** ERP customer number. */
  number: string;
  name: string;
  country: string | null;
  isActive: boolean;
  source: MasterDataSource;
  syncedAt: string | null;
}

export interface CustomerRef {
  id: Id;
  siteId: Id;
  number: string;
  name: string;
  country: string | null;
}

export interface CustomerQuery {
  q?: string;
  siteId?: Id;
  active?: boolean;
  page?: number;
  pageSize?: number;
}

export interface ConnectionTest {
  ok: boolean;
  message: string;
}

/** May a reference row be deleted, and if not, why. */
export interface Usage {
  canDelete: boolean;
  reason: string | null;
}

export type UsageKind = 'product-types' | 'defect-categories' | 'defect-types';

// ----- Release 4, batch G (D1): instruction documents with version control -----

export type DocumentKind = 'WorkInstruction' | 'PhotoGuide' | 'Drawing' | 'Other';
export type RevisionStatus = 'Draft' | 'InReview' | 'Approved' | 'Superseded';
export type RevisionChangeKind = 'Content' | 'Correction';
export type DocumentLanguage = 'en' | 'da' | 'pl' | 'it' | 'zh';
export type DocumentTarget = 'ProductType' | 'InspectionType' | 'Item';
/** Library status of a document. */
export type DocumentStatus = 'Approved' | 'ReviewDue' | 'InReview' | 'Draft' | 'Retired';
export type DocumentFileType = 'pdf' | 'docx' | 'xlsx' | 'jpg' | 'png' | 'heic';

export interface DocumentQuery {
  q?: string;
  linked?: DocumentTarget | '';
  /** NotRetired (default), Approved, InReview, Draft, ReviewDue, Retired or All. */
  status?: string;
  ownerId?: Id;
  /** A site id, or "group". */
  site?: string;
  waitingForMe?: boolean;
  page?: number;
  pageSize?: number;
}

export interface DocumentLinkSummary {
  target: DocumentTarget;
  targetId: Id;
  label: string;
  hidden: boolean;
}

export interface DocumentListItem {
  id: Id;
  number: string;
  title: string;
  kind: DocumentKind;
  siteId: Id | null;
  siteCode: string;
  ownerId: Id;
  ownerName: string;
  status: DocumentStatus;
  currentRevision: string | null;
  currentRevisionId: Id | null;
  effectiveAt: string | null;
  pendingRevision: string | null;
  pendingStatus: RevisionStatus | null;
  pendingEffectiveAt: string | null;
  fileType: DocumentFileType | null;
  pageCount: number | null;
  links: DocumentLinkSummary[];
  requiresRead: boolean;
  readCount: number;
  readerCount: number;
  newRevision: boolean;
  nextReviewDate: string | null;
  shareWithSupplier: boolean;
  waitingForMe: boolean;
  retiredAt: string | null;
}

export interface DocumentSummary {
  approved: number;
  approvedSites: number;
  waitingForApproval: number;
  waitingForMe: number;
  reviewDue: number;
  readPercent: number | null;
}

export interface DocumentFile {
  id: Id;
  language: DocumentLanguage;
  fileName: string;
  contentType: string;
  fileType: DocumentFileType;
  size: number;
  uploadedAt: string;
}

export interface DocumentRevision {
  id: Id;
  revision: string;
  sequence: number;
  status: RevisionStatus;
  changeKind: RevisionChangeKind;
  changeNote: string;
  plannedEffective: string | null;
  effectiveAt: string | null;
  supersededAt: string | null;
  pageCount: number | null;
  createdAt: string;
  createdByName: string;
  createdById: Id;
  submittedAt: string | null;
  approvedAt: string | null;
  approvedByName: string | null;
  returnComment: string | null;
  files: DocumentFile[];
  inspectionCount: number;
}

export interface DocumentApprover {
  userId: Id;
  name: string;
  jobTitle: string | null;
  status: 'Waiting' | 'Approved' | 'Returned';
  at: string | null;
  comment: string | null;
}

export interface DocumentLink {
  id: Id;
  target: DocumentTarget;
  targetId: Id;
  code: string;
  label: string;
  inspectionTypeIds: Id[];
  hidden: boolean;
}

export interface DocumentChecklistLink {
  templateId: Id;
  templateName: string;
  templateVersion: number;
  itemText: string;
  page: number;
}

export interface DocumentReader {
  userId: Id;
  name: string;
  siteCodes: string;
  productionUser: boolean;
  read: boolean;
  readAt: string | null;
  readRevision: string | null;
  newUser: boolean;
}

export interface DocumentHistoryEntry {
  at: string;
  userName: string;
  action: string;
  text: string;
}

export interface DocumentPermissions {
  canEdit: boolean;
  canNewRevision: boolean;
  canEditDraft: boolean;
  canSubmit: boolean;
  canApprove: boolean;
  canReturn: boolean;
  canDeleteDraft: boolean;
  canRetire: boolean;
  canRecordReview: boolean;
  canRemind: boolean;
  canOpenOlder: boolean;
}

export interface InstructionDocument {
  id: Id;
  number: string;
  title: string;
  kind: DocumentKind;
  siteId: Id | null;
  siteCode: string;
  usedAtSiteIds: Id[];
  siteCodes: string[];
  ownerId: Id;
  ownerName: string;
  shareWithSupplier: boolean;
  reviewMonths: number;
  nextReviewDate: string | null;
  retiredAt: string | null;
  retiredReason: string | null;
  requiresRead: boolean;
  status: DocumentStatus;
  currentRevisionId: Id | null;
  pendingRevisionId: Id | null;
  revisions: DocumentRevision[];
  approvers: DocumentApprover[];
  links: DocumentLink[];
  itemsViaProductTypes: number;
  checklistLinks: DocumentChecklistLink[];
  readers: DocumentReader[];
  readCount: number;
  history: DocumentHistoryEntry[];
  can: DocumentPermissions;
  version: Id;
}

export interface DocumentLinkInput {
  target: DocumentTarget;
  targetId: Id;
  inspectionTypeIds?: Id[];
  hidden?: boolean;
}

export interface CreateDocumentInput {
  title: string;
  kind: DocumentKind;
  /** null = group document. */
  siteId: Id | null;
  usedAtSiteIds?: Id[];
  ownerId?: Id | null;
  shareWithSupplier: boolean;
  links?: DocumentLinkInput[];
}

export interface UpdateDocumentInput {
  version: Id;
  title: string;
  kind: DocumentKind;
  usedAtSiteIds: Id[];
  ownerId: Id;
  shareWithSupplier: boolean;
  reviewMonths: number;
}

export interface RevisionInput {
  revision?: string | null;
  changeKind: RevisionChangeKind;
  changeNote?: string | null;
  /** yyyy-mm-dd; null = effective as soon as approved. */
  plannedEffective?: string | null;
}

export interface LinkedDocument {
  documentId: Id;
  linkId: Id | null;
  number: string;
  title: string;
  kind: DocumentKind;
  fileType: DocumentFileType | null;
  revision: string | null;
  status: DocumentStatus;
  inspectionTypeIds: Id[];
  requiresRead: boolean;
  hidden: boolean;
  source: 'Direct' | 'ProductType' | 'InspectionType';
  sourceLabel: string | null;
}

export interface InspectionInstruction {
  documentId: Id;
  number: string;
  title: string;
  kind: DocumentKind;
  revisionId: Id;
  revision: string;
  effectiveAt: string | null;
  changeNote: string;
  pageCount: number | null;
  fileType: DocumentFileType | null;
  languages: DocumentLanguage[];
  requiresRead: boolean;
  readAt: string | null;
  readRevision: string | null;
  updated: boolean;
  superseded: boolean;
}

export interface SupplierDocument {
  id: Id;
  number: string;
  title: string;
  kind: DocumentKind;
  revisionId: Id;
  revision: string;
  effectiveAt: string | null;
  fileType: DocumentFileType | null;
  languages: DocumentLanguage[];
  linkedTo: string[];
}

// ----- Release 4, batch H: 8D (P07), customer complaints (P18), supplier self-inspection (P15) -----

export type DisciplineStatus = 'NotStarted' | 'InProgress' | 'Done';
export const DISCIPLINE_STATUSES: DisciplineStatus[] = ['NotStarted', 'InProgress', 'Done'];

export interface CapaDiscipline {
  id: Id;
  /** 1 … 8 (D1 team … D8 recognise the team). */
  step: number;
  ownerId: Id | null;
  ownerName: string | null;
  dueDate: string | null;
  status: DisciplineStatus;
  text: string | null;
  /** D1: the team. */
  teamUserIds: Id[];
  teamNames: string[];
  overdue: boolean;
  completedAt: string | null;
  completedByName: string | null;
  /** Text and status. */
  canEdit: boolean;
  /** Owner, due date and team. */
  canAssign: boolean;
}

export interface CapaDisciplineInput {
  /** Left out keeps the text; empty clears it. */
  text?: string | null;
  status?: DisciplineStatus | null;
  ownerId?: Id | null;
  dueDate?: string | null;
  teamUserIds?: Id[] | null;
}

export type ComplaintStatus = 'Open' | 'Investigating' | 'Responded' | 'Closed';
export const COMPLAINT_STATUSES: ComplaintStatus[] = ['Open', 'Investigating', 'Responded', 'Closed'];

export interface ComplaintListItem {
  id: Id;
  number: string;
  siteId: Id;
  siteCode: string;
  /** Round 3, batch B: the customer of the customer list; null when not linked. */
  customerId: Id | null;
  customerNo: string | null;
  customerName: string;
  customerReference: string | null;
  receivedOn: string;
  orderNo: string;
  itemNo: string;
  itemName: string;
  lotNo: string;
  defectTypeId: Id | null;
  supplierName: string | null;
  severity: Severity;
  status: ComplaintStatus;
  ownerId: Id;
  ownerName: string;
  responseDue: string;
  overdue: boolean;
  justified: boolean | null;
  /** Number of attached files. */
  attachments: number;
  description: string;
  createdAt: string;
}

export type AttachmentKind = 'image' | 'pdf' | 'word' | 'excel' | 'powerpoint' | 'email' | 'text';

/** Round 3, batch B: a file attached to a complaint. */
export interface ComplaintAttachment {
  id: Id;
  fileName: string;
  contentType: string;
  kind: AttachmentKind;
  size: number;
  /** JPEG, PNG, WebP, GIF and PDF show in the browser. */
  previewable: boolean;
  caption: string | null;
  uploadedAt: string;
  uploadedByName: string;
}

export interface ComplaintPermissions {
  canEdit: boolean;
  canAssign: boolean;
  canStart: boolean;
  canRespond: boolean;
  canClose: boolean;
  canReopen: boolean;
  /** Link inspections, raise or link an NCR and a CAPA, attach files. */
  canLink: boolean;
  /** Remove attached files (the rule of editing the complaint). */
  canDeleteAttachments: boolean;
  canRaiseCapa: boolean;
}

export interface Complaint {
  id: Id;
  number: string;
  siteId: Id;
  siteCode: string;
  customerId: Id | null;
  customerNo: string | null;
  customerName: string;
  customerReference: string | null;
  receivedOn: string;
  orderNo: string;
  itemNo: string;
  itemName: string;
  lotNo: string;
  quantity: number | null;
  unit: string;
  defectTypeId: Id | null;
  supplierId: Id | null;
  supplierName: string | null;
  description: string;
  severity: Severity;
  status: ComplaintStatus;
  ownerId: Id;
  ownerName: string;
  responseDue: string;
  overdue: boolean;
  justified: boolean | null;
  response: string | null;
  respondedAt: string | null;
  closureComment: string | null;
  closedAt: string | null;
  closedByName: string | null;
  ncr: LinkedRecord | null;
  capa: LinkedRecord | null;
  inspections: LinkedInspection[];
  attachments: ComplaintAttachment[];
  createdByName: string;
  createdAt: string;
  history: CapaHistoryEntry[];
  version: Id;
  can: ComplaintPermissions;
}

export interface ComplaintQuery {
  q?: string;
  siteId?: Id;
  /** One status or several separated by commas. */
  status?: string;
  severity?: Severity;
  /** Round 3, batch B: the customer (customer list id). */
  customerId?: Id;
  /** Only complaints linked (true) or not linked (false) to the customer list. */
  linked?: boolean;
  supplierId?: Id;
  defectTypeId?: Id;
  /** Dashboard drill-down: the defect type's category; exact item number. */
  defectCategoryId?: Id;
  itemNo?: string;
  ownerId?: Id;
  mine?: boolean;
  overdue?: boolean;
  inspectionId?: Id;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

export interface ComplaintInput {
  /** Create only. */
  siteId?: Id | null;
  /** Update only. */
  version?: Id;
  /** Round 3, batch B: the customer from the site's customer list. */
  customerId?: Id | null;
  /** Free text only for a site without customers, or the unchanged text of a complaint that is not linked. */
  customerName?: string | null;
  customerReference?: string | null;
  receivedOn?: string | null;
  orderNo?: string | null;
  itemNo?: string | null;
  itemName?: string | null;
  lotNo?: string | null;
  quantity?: number | null;
  unit?: string | null;
  defectTypeId?: Id | null;
  supplierId?: Id | null;
  description?: string | null;
  severity?: Severity | null;
  ownerId?: Id | null;
  responseDue?: string | null;
  /** Create only: link this inspection. */
  inspectionId?: Id | null;
}

export type ComplaintLinkKind = 'Inspection' | 'Ncr' | 'Capa';

export type SelfInspectionStatus = 'Assigned' | 'InProgress' | 'Submitted' | 'Accepted' | 'Rejected' | 'Cancelled';
export const SELF_INSPECTION_STATUSES: SelfInspectionStatus[] = ['Assigned', 'InProgress', 'Submitted', 'Accepted', 'Rejected', 'Cancelled'];
export type ReliefKind = 'None' | 'Reduced' | 'Replace';
export const RELIEF_KINDS: ReliefKind[] = ['None', 'Reduced', 'Replace'];

export interface SelfInspectionListItem {
  id: Id;
  number: string;
  siteId: Id;
  siteCode: string;
  supplierId: Id;
  supplierName: string;
  orderNo: string;
  itemNo: string;
  itemName: string;
  quantity: number;
  unit: string;
  shipDate: string | null;
  dueDate: string;
  status: SelfInspectionStatus;
  result: 'None' | 'Pass' | 'Fail';
  relief: ReliefKind;
  overdue: boolean;
  templateName: string;
  usedByInspectionNumber: string | null;
  submittedAt: string | null;
  createdAt: string;
}

export interface SelfInspectionAnswer {
  itemId: string;
  outcome: AnswerOutcome;
  numberValue: number | null;
  textValue: string | null;
  choices: string[];
  comment: string | null;
}

export interface SelfInspectionPhoto {
  id: Id;
  itemId: string | null;
  uploadedAt: string;
}

export interface SelfInspectionDocument {
  id: Id;
  number: string;
  title: string;
  revision: string;
}

export interface SelfInspection {
  id: Id;
  number: string;
  siteId: Id;
  siteCode: string;
  siteName: string;
  supplierId: Id;
  supplierName: string;
  orderNo: string;
  itemNo: string;
  itemName: string;
  quantity: number;
  unit: string;
  shipDate: string | null;
  dueDate: string;
  overdue: boolean;
  instructions: string | null;
  templateId: Id;
  templateName: string;
  templateVersion: number;
  content: TemplateContent;
  status: SelfInspectionStatus;
  result: 'None' | 'Pass' | 'Fail';
  performedBy: string | null;
  supplierComment: string | null;
  returnComment: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewedByName: string | null;
  reviewComment: string | null;
  relief: ReliefKind;
  /** Internal only: the incoming inspection that followed the lot. */
  usedByInspection: LinkedInspection | null;
  answers: SelfInspectionAnswer[];
  photos: SelfInspectionPhoto[];
  hiddenItemIds: string[];
  /** Why it cannot be submitted yet. */
  missing: string[];
  /** Documents shared with suppliers that apply to the item. */
  documents: SelfInspectionDocument[];
  createdByName: string;
  createdAt: string;
  /** Internal only. */
  history: CapaHistoryEntry[];
  version: Id;
  can: { canAnswer: boolean; canSubmit: boolean; canReview: boolean; canCancel: boolean };
}

export interface SelfInspectionQuery {
  q?: string;
  siteId?: Id;
  supplierId?: Id;
  status?: string;
  page?: number;
  pageSize?: number;
}

export interface CreateSelfInspectionInput {
  siteId?: Id | null;
  supplierId?: Id | null;
  templateId?: Id | null;
  /** A purchase order fills order, item, supplier and quantity. */
  orderId?: Id | null;
  orderNo?: string | null;
  itemNo?: string | null;
  itemName?: string | null;
  quantity?: number | null;
  unit?: string | null;
  shipDate?: string | null;
  dueDate?: string | null;
  instructions?: string | null;
}

export type SelfInspectionDecision = 'Accept' | 'Return' | 'Reject';

export interface SelfInspectionRule {
  supplierId: Id | null;
  productTypeId: Id | null;
  relief: ReliefKind;
}

export interface SelfInspectionSettings {
  defaultRelief: ReliefKind;
  rules: SelfInspectionRule[];
  validDays: number;
}

export interface SelfInspectionScore {
  reviewed: number;
  accepted: number;
  rejected: number;
  acceptanceRate: number | null;
  /** Accepted self-inspections whose incoming inspection then failed. */
  disagreements: number;
}

// ----- Release 4, batch I: e-mail through Microsoft Graph, reporting API, AI assistance -----

export type EmailProvider = 'Outbox' | 'Smtp' | 'Graph';

export interface EmailStatus {
  provider: EmailProvider;
  sender: string | null;
  /** e.g. "App registration" or "Managed identity". */
  authentication: string | null;
  tenantId: string | null;
  clientId: string | null;
  secretConfigured: boolean;
  saveToSentItems: boolean;
  problems: string[];
  waiting: number;
  retrying: number;
  failed: number;
  sentLast7Days: number;
  lastSentAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  maxAttempts: number;
  retryMinutes: number[];
  jobLastRunAt: string | null;
  jobLastResult: string | null;
}

export interface EmailTestResult {
  sent: boolean;
  queued: boolean;
  message: string;
  outboxId: Id;
}

export interface EmailRetryResult {
  count: number;
}

export type ReportingKeyStatus = 'Active' | 'Expired' | 'Revoked';

export interface ReportingKey {
  id: Id;
  name: string;
  prefix: string;
  /** Empty: every site. */
  siteIds: Id[];
  siteCodes: string[];
  createdAt: string;
  createdByName: string;
  expiresAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  status: ReportingKeyStatus;
}

export interface ReportingKeyInput {
  name: string;
  siteIds: Id[];
  /** 1–730; null never expires. */
  expiresInDays: number | null;
}

export interface ReportingKeyCreated {
  key: ReportingKey;
  /** The whole key: shown once. */
  secret: string;
}

export interface ReportingColumn {
  name: string;
  type: 'text' | 'number' | 'integer' | 'boolean' | 'date' | 'datetime';
  description: string;
}

export interface ReportingDataset {
  name: string;
  description: string;
  dateColumn: string | null;
  columns: ReportingColumn[];
}

export interface ReportingOverview {
  basePath: string;
  defaultPageSize: number;
  maxPageSize: number;
  datasets: ReportingDataset[];
  keys: ReportingKey[];
}

export interface AiStatus {
  enabled: boolean;
  defectSuggestions: boolean;
  rootCauseSuggestions: boolean;
  /** Canned example suggestions, not a real AI service. */
  demo: boolean;
}

export type AiProviderName = 'None' | 'AzureOpenAI' | 'Anthropic' | 'Demo';

export interface AiAdmin {
  provider: AiProviderName;
  configured: boolean;
  demo: boolean;
  endpoint: string | null;
  model: string | null;
  keyConfigured: boolean;
  problems: string[];
  enabled: boolean;
  defectSuggestions: boolean;
  rootCauseSuggestions: boolean;
  acceptedLast30Days: number;
}

export interface AiSettingsInput {
  enabled: boolean;
  defectSuggestions: boolean;
  rootCauseSuggestions: boolean;
}

export interface AiTestResult {
  ok: boolean;
  message: string;
  milliseconds: number;
}

export interface DefectSuggestionInput {
  inspectionId: Id;
  itemId?: string | null;
  text: string;
}

export interface DefectTypeSuggestion {
  defectTypeId: Id;
  code: string;
  name: string;
  categoryName: string;
  severity: Severity;
  reason: string;
}

export interface DefectSuggestions {
  suggestions: DefectTypeSuggestion[];
  demo: boolean;
}

export interface RootCauseSuggestion {
  whys: string[];
  rootCause: string;
  actions: { kind: CapaActionKind; description: string }[];
  demo: boolean;
}

export interface AiAcceptInput {
  kind: 'defectType' | 'rootCause' | 'action';
  entityType: 'Inspection' | 'Capa';
  entityId: Id;
  text: string;
  edited: boolean;
}
