import type {
  AuditEvent,
  DevConfig,
  DevUser,
  Id,
  JobResult,
  LanguageCode,
  Me,
  NotificationList,
  OutboxMessage,
  Paged,
  ProblemDetails,
  Site,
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

  // Reference data
  getSites(): Promise<Site[]>;

  // Notifications
  getNotifications(): Promise<NotificationList>;
  markNotificationRead(id: Id): Promise<void>;
  markAllNotificationsRead(): Promise<void>;

  // System administration
  getAudit(query?: { entityType?: string; entityId?: Id; page?: number; pageSize?: number }): Promise<Paged<AuditEvent>>;
  getOutbox(): Promise<OutboxMessage[]>;
  runJobs(): Promise<JobResult[]>;
}
