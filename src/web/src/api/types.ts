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
  language: LanguageCode;
  authMode: AuthMode;
}

export interface DevConfig {
  authMode: AuthMode;
  accessCodeRequired: boolean;
  httpsRequired?: boolean;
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

export interface AuditEvent {
  at: string;
  userName: string;
  entityType: string;
  entityId: Id | null;
  action: string;
  text: string;
}

export interface OutboxMessage {
  id: Id;
  createdAt: string;
  to: string;
  subject: string;
  body: string;
  sentAt: string | null;
  lastError: string | null;
}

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

// Display formats (fixed for now; kept as types so lib/displayFormat stays reusable).
export type DateFormat = 'd MMM yyyy' | 'dd-MM-yyyy' | 'yyyy-MM-dd' | 'dd.MM.yyyy' | 'dd/MM/yyyy' | 'MM/dd/yyyy';
export type NumberFormat = 'en-GB' | 'da-DK' | 'de-DE';
export type ThemePreference = 'light' | 'dark' | 'system';
