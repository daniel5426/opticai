import { notifyRecordWrite } from "./record-changes";
import type { ApiResult } from "./api-error";
import { hasUnsavedWork } from "./unsaved-work";
import { appendClientSearchParams, type ClientSearchFields } from "./client-search-fields";
import type { InventoryImportPreview, InventoryImportRow, ImportDiagnostic } from './inventory-import';
import { normalizeApiBaseUrl } from '@/services/api-base-url';
import { getActiveLocale } from "@/localization/locale";
import i18n from "@/localization/i18n";
import { fullExamsList } from './exam-field-mappings';
import { 
  User, Company, Clinic, Client, Family, Settings, OpticalExam, Appointment, 
  File, MedicalLog, Order, ClientOrdersContext, Billing, BillingPayment, ExamLayout, ExamLayoutActivations, ExamLayoutInstance,
  LookupSupplier, LookupClinic, LookupOrderType, LookupReferralType,
  LookupLensModel, LookupColor, LookupMaterial, LookupCoating,
  LookupManufacturer, LookupFrameModel, LookupContactLensType,
  LookupContactEyeLensType, LookupContactEyeMaterial, LookupCleaningSolution,
  LookupDisinfectionSolution, LookupRinsingSolution, LookupManufacturingLab,
  LookupAdvisor, Referral, ReferralEye, OrderLineItem,
  ContactLensOrderEntity, ContactLensDiameters, ContactLensDetails,
  KeratometerContactLens, ContactLensExam, OldContactLenses,
  OverRefraction, WorkShift, Campaign, CampaignClientExecution,
  Chat, ChatMessage, EmailLog, NotesExam, OldRefExam,
  UncorrectedVAExam, KeratometerExam, KeratometerFullExam,
  CornealTopographyExam, CoverTestExam, SchirmerTestExam,
  AnamnesisExam, SensationVisionStabilityExam, DiopterAdjustmentPanel,
  FusionRangeExam, MaddoxRodExam, StereoTestExam, RGExam,
  OcularMotorAssessmentExam, OldRefractionExam, OldRefractionExtensionExam,
  ObjectiveExam, SubjectiveExam, AdditionExam, FinalSubjectiveExam,
  FinalPrescriptionExam, RetinoscopExam, RetinoscopDilationExam,
  CompactPrescriptionExam, RecentClientVisit, PrescriptionSearchCriteria,
  PrescriptionSearchResult, ClientMergeResult, SearchClientDetails
} from './db/schema-interface';
import { CalendarHoliday } from './clinic-holidays';
import type { ClientDuplicate, ClientDuplicateGroup, ClientMergePreview, MergeChoices } from './client-identity';
import {
  CatalogVariant,
  DiscoveryCandidate,
  DiscoveryCandidatePage,
  DiscoveryRun,
  InventoryMovement,
  InventorySelection,
} from './inventory';
import type {
  AnalyticsRange,
  CompanyAnalyticsResponse,
  InventoryAnalyticsResponse,
  WorkforceAnalyticsResponse,
} from "./analytics";
import type { TrashCounts, TrashItem, TrashPage } from "./trash";

const API_BASE_URL = normalizeApiBaseUrl(import.meta.env.VITE_API_URL);
const EXAM_WRITE_HEADERS = {
  'X-Prysm-Exam-Write': 'replace-v1',
  'X-Prysm-Exam-Components': fullExamsList.join(','),
};

function getFallbackApiBaseUrl(baseUrl: string): string | null {
  try {
    const url = new URL(baseUrl);
    if (url.hostname !== 'localhost') return null;
    if (url.port === '8000') {
      url.port = '8001';
      return url.toString().replace(/\/$/, '');
    }
    if (url.port === '8001') {
      url.port = '8000';
      return url.toString().replace(/\/$/, '');
    }
    return null;
  } catch {
    if (baseUrl.includes('localhost:8000')) {
      return baseUrl.replace('localhost:8000', 'localhost:8001');
    }
    if (baseUrl.includes('localhost:8001')) {
      return baseUrl.replace('localhost:8001', 'localhost:8000');
    }
    return null;
  }
}

type ApiResponse<T> = ApiResult<T>;

type RefreshResult = 'refreshed' | 'rejected' | 'unavailable';

// Long jobs and uploads report their own progress; everything else must answer.
const UNTIMED_ENDPOINTS = /^\/(ai|agent|supply|scanner|campaigns|table-exports|migration|migration-source-data|clinics\/\d+\/data-prune)(\/|$)/;
const REQUEST_TIMEOUT_MS = 90_000;

/** A successful answer may have no body (204), and that is not an error. */
async function readAnswer(response: Response): Promise<any> {
  if (response.status === 204) return undefined;
  if (typeof response.text !== 'function') return response.json();
  const body = await response.text();
  return body ? JSON.parse(body) : undefined;
}

export interface SubscriptionSummary {
  status: 'pending_checkout' | 'trialing' | 'active' | 'legacy_active' | 'past_due' | 'read_only' | 'cancelled';
  access_mode: 'full' | 'billing_only' | 'read_only' | 'suspended';
  workspace_access_mode?: SubscriptionSummary['access_mode'];
  provider?: string;
  amount_minor?: number | null;
  automatic_billing?: boolean;
  access_override?: string | null;
  entitlements?: { ai: boolean; campaigns: boolean };
  payment_method?: { last4: string | null; brand: string | null } | null;
  renewal_setup_incomplete?: boolean;
  can_administer?: boolean;
  plan_code: string;
  pending_plan_code: string | null;
  usage: { clinics: number; staff: number };
  limits: { clinics: number | null; staff: number | null };
  trial_ends_at: string | null;
  current_period_ends_at: string | null;
  grace_ends_at: string | null;
  cancel_at_period_end: boolean;
  pending_change_at: string | null;
  can_manage_billing: boolean;
}

export interface AuthPayload {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  status: 'authenticated';
  user: User;
  company?: Company | null;
  clinic?: Clinic | null;
}

export interface SetupRequiredPayload {
  status: 'setup_required';
  setup_token: string;
  email: string;
  full_name?: string | null;
  auth_provider?: 'email' | 'google';
}

export type AuthResult = AuthPayload | SetupRequiredPayload;

const requestKeyHeader = (key?: string): Record<string, string> => key ? { 'Idempotency-Key': key } : {};

class ApiClient {
  private baseUrl: string;
  private token: string | null = null;
  private refreshToken: string | null = null;
  private clinicTrustToken: string | null = null;
  private clinicTrustClinicId: number | null = null;
  private refreshTokenPromise: Promise<RefreshResult> | null = null;
  private sessionVersion = 0;

  private emitTrashCreated(endpoint: string, options: RequestInit, data: any) {
    notifyRecordWrite(endpoint, options, data);
    if (
      typeof window !== "undefined" &&
      options.method?.toUpperCase() === "DELETE" &&
      !endpoint.startsWith("/trash/") &&
      data?.trash_item_id
    ) {
      window.dispatchEvent(new CustomEvent("prysm:trash-created", { detail: data }))
    }
  }

  constructor(baseUrl: string = API_BASE_URL) {
    this.baseUrl = baseUrl;
    if (typeof localStorage !== 'undefined') {
      this.token = localStorage.getItem('auth_token');
      this.refreshToken = localStorage.getItem('auth_refresh_token');
      this.clinicTrustToken = localStorage.getItem('clinicTrustToken');
      try {
        // Older installations bind their trust to the clinic already stored on this device.
        this.clinicTrustClinicId = Number(localStorage.getItem('clinicTrustClinicId')) ||
          JSON.parse(localStorage.getItem('selectedClinic') || 'null')?.id || null;
      } catch {}
    }
  }

  private decodeJwt(token: string): any | null {
    try {
      const parts = token.split('.');
      if (parts.length !== 3) return null;
      const payload = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const decoded = JSON.parse(atob(payload));
      return decoded;
    } catch {
      return null;
    }
  }

  private isTokenExpiringSoon(token: string, bufferSeconds: number = 60): boolean {
    const payload = this.decodeJwt(token);
    if (!payload?.exp) return false;
    const now = Math.floor(Date.now() / 1000);
    return payload.exp <= now + bufferSeconds;
  }

  /** The browser tabs of one app share their sign-in; only the token of the same staff member may be reused. */
  private adoptStoredSession(): boolean {
    if (typeof localStorage === 'undefined') return false;
    const access = localStorage.getItem('auth_token');
    const refresh = localStorage.getItem('auth_refresh_token');
    if (!access || !refresh || refresh === this.refreshToken) return false;
    const stored = this.decodeJwt(access);
    const own = this.token ? this.decodeJwt(this.token) : null;
    if (own && (stored?.user_id !== own.user_id || stored?.clinic_id !== own.clinic_id)) return false;
    this.token = access;
    this.refreshToken = refresh;
    return true;
  }

  private async refreshTokenIfPossible(): Promise<boolean> {
    return await this.refreshSession() === 'refreshed';
  }

  /**
   * For a request the server refused. If the session was renewed after that request left, the refusal is old news:
   * renewing again would end the session the other requests are using now.
   */
  private async renewAfterRefusal(usedToken: string | null): Promise<RefreshResult> {
    return this.token && this.token !== usedToken ? 'refreshed' : this.refreshSession();
  }

  private async refreshSession(): Promise<RefreshResult> {
    if (this.refreshTokenPromise) {
      return this.refreshTokenPromise;
    }

    const sessionVersion = this.sessionVersion;
    const exchange = async (): Promise<RefreshResult> => {
      try {
        // Another tab may have renewed the session already; its token replaced ours.
        if (this.adoptStoredSession() && this.token && !this.isTokenExpiringSoon(this.token, 5)) return 'refreshed';
        if (!this.refreshToken && typeof localStorage !== 'undefined') {
          this.refreshToken = localStorage.getItem('auth_refresh_token');
        }
        if (!this.refreshToken) return 'rejected';

        const res = await fetch(`${this.baseUrl}/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: this.refreshToken })
        });
        // Only the server's refusal ends a session. An outage does not.
        if (!res.ok) return res.status === 401 || res.status === 403 ? 'rejected' : 'unavailable';

        const data = await res.json();
        if (data?.access_token && data?.refresh_token) {
          if (sessionVersion !== this.sessionVersion) {
            this.revokeSession(data.access_token);
            return 'rejected';
          }
          this.storeSessionTokens(data.access_token, data.refresh_token);
          return 'refreshed';
        }
        return 'unavailable';
      } catch {
        return 'unavailable';
      }
    };
    // A refresh token works once, so only one tab may exchange it at a time.
    const refreshPromise: Promise<RefreshResult> = typeof navigator !== 'undefined' && navigator.locks
      ? navigator.locks.request('prysm-session-refresh', () => exchange()) as unknown as Promise<RefreshResult>
      : exchange();

    this.refreshTokenPromise = refreshPromise;
    try {
      return await refreshPromise;
    } catch {
      return 'unavailable';
    } finally {
      if (this.refreshTokenPromise === refreshPromise) {
        this.refreshTokenPromise = null;
      }
    }
  }

  public scannerRequest<T>(path: string, options?: RequestInit) {
    return this.request<T>(`/scanner${path}`, options);
  }

  public async scannerFetch(path: string, options: RequestInit = {}) {
    const sessionVersion = this.sessionVersion;
    const headers = new Headers(options.headers);
    let usedToken: string | null = null;
    const perform = () => {
      usedToken = this.token;
      if (this.token) headers.set('Authorization', `Bearer ${this.token}`);
      return fetch(`${this.baseUrl}/scanner${path}`, { ...options, headers, cache: 'no-store' });
    };
    let response = await perform();
    if (response.status === 401 && sessionVersion === this.sessionVersion &&
        !options.signal?.aborted && await this.renewAfterRefusal(usedToken) === 'refreshed' &&
        sessionVersion === this.sessionVersion && !options.signal?.aborted) response = await perform();
    return response;
  }

  public discountRequest<T>(path: string, options?: RequestInit) {
    return this.request<T>(`/discounts${path}`, options);
  }

  public terminalPaymentRequest<T>(path: string, options?: RequestInit) {
    return this.request<T>(`/terminal-payments${path}`, options);
  }

  public orderGroupRequest<T>(path: string, options?: RequestInit) {
    return this.request<T>(`/order-groups${path}`, options);
  }

  public clinicReportRequest<T>(path: string, options?: RequestInit) {
    return this.request<T>(`/clinic-reports${path}`, options);
  }

  public async clinicReportFetch(path: string, options: RequestInit = {}): Promise<Response> {
    const sessionVersion = this.sessionVersion;
    const headers = new Headers(options.headers);
    if (options.body) headers.set('Content-Type', 'application/json');
    let usedToken: string | null = null;
    const perform = () => {
      usedToken = this.token;
      if (this.token) headers.set('Authorization', `Bearer ${this.token}`);
      return fetch(`${this.baseUrl}/clinic-reports${path}`, { ...options, headers, cache: 'no-store' });
    };
    let response = await perform();
    if (response.status === 401 && sessionVersion === this.sessionVersion &&
        !options.signal?.aborted && await this.renewAfterRefusal(usedToken) === 'refreshed' &&
        sessionVersion === this.sessionVersion && !options.signal?.aborted) response = await perform();
    return response;
  }

  public calendarEventRequest<T>(path: string, options?: RequestInit) {
    return this.request<T>(`/calendar-events${path}`, options);
  }

  public async tableExportFetch(path: string, options: RequestInit = {}): Promise<Response> {
    if (path && !/^\/(?:count|[a-zA-Z0-9-]+(?:\/(?:cancel|download))?)$/.test(path)) throw new Error('tableExport.invalidRequest');
    const sessionVersion = this.sessionVersion;
    const headers = new Headers(options.headers);
    if (options.body) headers.set('Content-Type', 'application/json');
    let usedToken: string | null = null;
    const perform = () => {
      usedToken = this.token;
      if (this.token) headers.set('Authorization', `Bearer ${this.token}`);
      return fetch(`${this.baseUrl}/table-exports${path}`, { ...options, headers, cache: 'no-store' });
    };
    let response = await perform();
    if (response.status === 401 && sessionVersion === this.sessionVersion &&
        !options.signal?.aborted && await this.renewAfterRefusal(usedToken) === 'refreshed' &&
        sessionVersion === this.sessionVersion && !options.signal?.aborted) response = await perform();
    return response;
  }

  public async agentFetch(path: string, options: RequestInit = {}, nativeFetch?: typeof fetch): Promise<Response> {
    if (!/^\/api\/(agents24(?:\/|$)|v1\/agent(?:\/|$))/.test(path)) throw new Error('Invalid agent request');
    const sessionVersion = this.sessionVersion;
    const headers = new Headers(options.headers);
    let usedToken: string | null = null;
    const perform = () => {
      usedToken = this.token;
      if (this.token) headers.set('Authorization', `Bearer ${this.token}`);
      const url = nativeFetch ? new URL(path, new URL(this.baseUrl).origin).toString() : path;
      return (nativeFetch || fetch)(url, { ...options, headers, redirect: 'error' });
    };
    let response = await perform();
    if (response.status === 401 && sessionVersion === this.sessionVersion &&
        !options.signal?.aborted && await this.renewAfterRefusal(usedToken) === 'refreshed' &&
        sessionVersion === this.sessionVersion && !options.signal?.aborted) response = await perform();
    return response;
  }

  private async request<T>(
    endpoint: string,
    options: RequestInit = {}
  ): Promise<ApiResponse<T>> {
    const url = `${this.baseUrl}${endpoint}`;
    const sessionVersion = this.sessionVersion;
    const suppressUnauthorized = Boolean((options as any).suppressUnauthorized);
    
    const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
    const headers: Record<string, string> = {
      ...(options.headers as Record<string, string> || {}),
    };
    if (!isFormData) {
      headers['Content-Type'] = headers['Content-Type'] || 'application/json';
    }

    const isPublicEndpoint =
      endpoint.includes('/public') ||
      endpoint.startsWith('/auth/register/') ||
      endpoint === '/auth/clinic/trust' ||
      endpoint.startsWith('/auth/login/') ||
      endpoint === '/auth/refresh';
    let effectiveToken = this.token;
    if (!isPublicEndpoint) {
      if (effectiveToken) {
        headers['Authorization'] = `Bearer ${effectiveToken}`;
      }
    }

    const isWrite = !['GET', 'HEAD'].includes((options.method || 'GET').toUpperCase());
    let timedOut = false;
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (options.signal?.aborted) abort();
    options.signal?.addEventListener('abort', abort, { once: true });
    const timer = isFormData || UNTIMED_ENDPOINTS.test(endpoint) ? undefined
      : setTimeout(() => { timedOut = true; abort(); }, REQUEST_TIMEOUT_MS);

    try {
      const fetchOptions: RequestInit = {
        ...options,
        signal: controller.signal,
        headers,
        cache: (options as any)?.cache ?? 'no-store',
      };
      let response = await fetch(url, fetchOptions);
      if (!isPublicEndpoint && sessionVersion !== this.sessionVersion) return { error: 'aborted', aborted: true, outcomeUnknown: isWrite };

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        const emitSubscriptionError = (statusCode: number, detail: unknown) => {
          if (typeof window !== 'undefined' && endpoint !== '/subscriptions/me' && (statusCode === 402 || statusCode === 409)) {
            window.dispatchEvent(new CustomEvent('subscription:attention', { detail: { status: statusCode, detail } }));
          }
        };
        if (response.status === 401) {
          const hadAuthHeader = Boolean(headers['Authorization']);
          if (hadAuthHeader && !isPublicEndpoint && !suppressUnauthorized) {
            if (sessionVersion !== this.sessionVersion) return { error: 'aborted', aborted: true };
            // A second round covers a session that was renewed again while the first repeat was on its way.
            let usedToken = effectiveToken;
            let renewal: RefreshResult = 'rejected';
            for (let round = 0; round < 2; round += 1) {
              if (round > 0 && (!this.token || this.token === usedToken)) break;
              renewal = await this.renewAfterRefusal(usedToken);
              if (sessionVersion !== this.sessionVersion) return { error: 'aborted', aborted: true };
              if (renewal !== 'refreshed' || !this.token) break;
              usedToken = this.token;
              headers['Authorization'] = `Bearer ${usedToken}`;
              response = await fetch(url, fetchOptions);
              if (sessionVersion !== this.sessionVersion) return { error: 'aborted', aborted: true, outcomeUnknown: isWrite };
              if (response.ok) {
                const data = await readAnswer(response);
                if (sessionVersion !== this.sessionVersion) return { error: 'aborted', aborted: true, outcomeUnknown: isWrite };
                this.emitTrashCreated(endpoint, options, data);
                return { data };
              }
              if (response.status !== 401) {
                const retryError = await response.json().catch(() => errorData);
                const detail = (retryError && (retryError as any).detail) || `HTTP ${response.status}`;
                emitSubscriptionError(response.status, detail);
                return { error: typeof detail === 'string' ? (detail.startsWith('companyClients.') ? i18n.t(detail) : detail) : (detail?.code || `HTTP ${response.status}`), errorDetail: detail, status: response.status };
              }
            }
            // The server could not be asked; keep the session and let the caller retry.
            if (renewal === 'unavailable') return { error: 'HTTP 503', status: 503 };
            this.dropTokens();
            // An open form with unsaved work stays in place while its owner signs in again.
            if (!hasUnsavedWork()) try {
              if (typeof localStorage !== 'undefined') {
                localStorage.removeItem('currentUser');
                localStorage.removeItem('currentUserId');
              }
            } catch {}
            try {
              if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('auth:unauthorized'));
              }
            } catch {}
          }
        }
        const second = await response.json().catch(() => errorData);
        const detail = (second && (second as any).detail) || `HTTP ${response.status}`;
        emitSubscriptionError(response.status, detail);
        return { error: typeof detail === 'string' ? (detail.startsWith('companyClients.') ? i18n.t(detail) : detail) : (detail?.code || `HTTP ${response.status}`), errorDetail: detail, status: response.status };
      }

      const data = await readAnswer(response);
      if (!isPublicEndpoint && sessionVersion !== this.sessionVersion) return { error: 'aborted', aborted: true, outcomeUnknown: isWrite };
      this.emitTrashCreated(endpoint, options, data);
      return { data };
    } catch (error) {
      // A caller cancelled the request; this is not a network failure.
      if ((!isPublicEndpoint && sessionVersion !== this.sessionVersion) ||
          (!timedOut && error instanceof DOMException && error.name === 'AbortError')) {
        return { error: 'aborted', aborted: true, outcomeUnknown: isWrite };
      }
      if (timedOut) return { error: 'timeout', outcomeUnknown: isWrite };
      const fallbackBaseUrl = getFallbackApiBaseUrl(this.baseUrl);
      if (fallbackBaseUrl) {
        try {
          const fallbackUrl = `${fallbackBaseUrl}${endpoint}`;
          const fallbackResponse = await fetch(fallbackUrl, {
            ...options,
            headers,
            cache: (options as any)?.cache ?? 'no-store',
          });

          if (fallbackResponse.ok) {
            this.baseUrl = fallbackBaseUrl;
            const data = await fallbackResponse.json();
            if (!isPublicEndpoint && sessionVersion !== this.sessionVersion) return { error: 'aborted', aborted: true };
            this.emitTrashCreated(endpoint, options, data);
            return { data };
          }
        } catch {}
      }

      // Dispatch network error event for ServerStatusContext
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('api:network-error', { 
          detail: { isNetworkError: true, error } 
        }));
      }
      return { error: error instanceof Error ? error.message : 'Network error', outcomeUnknown: isWrite };
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
    }
  }

  setToken(token: string) {
    this.setSessionTokens(token);
  }

  setSessionTokens(token: string, refreshToken?: string) {
    this.sessionVersion += 1;
    this.refreshTokenPromise = null;
    this.storeSessionTokens(token, refreshToken);
  }

  replaceSessionTokens(token: string, refreshToken: string) {
    const previousToken = this.token;
    this.setSessionTokens(token, refreshToken);
    if (previousToken && previousToken !== token) this.revokeSession(previousToken);
  }

  private revokeSession(token: string) {
    void fetch(`${this.baseUrl}/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => undefined);
  }

  private storeSessionTokens(token: string, refreshToken?: string) {
    this.token = token;
    if (refreshToken) this.refreshToken = refreshToken;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('auth_token', token);
      if (refreshToken) localStorage.setItem('auth_refresh_token', refreshToken);
    }
  }

  clearToken() {
    this.sessionVersion += 1;
    this.refreshTokenPromise = null;
    this.token = null;
    this.refreshToken = null;
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('auth_token');
      localStorage.removeItem('auth_refresh_token');
    }
  }

  /** Forget a session the server refused, without signing out another tab that has a newer one. */
  private dropTokens() {
    const stored = typeof localStorage === 'undefined' ? null : localStorage.getItem('auth_refresh_token');
    const replaced = stored && stored !== this.refreshToken ? localStorage.getItem('auth_token') : null;
    this.clearToken();
    if (stored && replaced) {
      localStorage.setItem('auth_token', replaced);
      localStorage.setItem('auth_refresh_token', stored);
    }
  }

  setClinicTrustToken(token: string, clinicId: number) {
    this.clinicTrustToken = token;
    this.clinicTrustClinicId = clinicId;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('clinicTrustToken', token);
      localStorage.setItem('clinicTrustClinicId', String(clinicId));
    }
  }

  getClinicTrustToken(clinicId?: number) {
    if (typeof localStorage !== 'undefined') {
      const storedToken = localStorage.getItem('clinicTrustToken');
      const storedClinicId = Number(localStorage.getItem('clinicTrustClinicId')) || null;
      if (storedClinicId) this.clinicTrustClinicId = storedClinicId;
      this.clinicTrustToken = storedToken;
    }
    if (clinicId !== undefined && clinicId !== this.clinicTrustClinicId) return null;
    return this.clinicTrustToken;
  }

  clearClinicTrustToken() {
    this.clinicTrustToken = null;
    this.clinicTrustClinicId = null;
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('clinicTrustToken');
      localStorage.removeItem('clinicTrustClinicId');
    }
  }

  async getCurrentSession(options?: { suppressUnauthorized?: boolean }) {
    return this.request<{ user: User; company?: Company | null; clinic?: Clinic | null }>('/auth/me', options as any);
  }

  async getCurrentUser(options?: { suppressUnauthorized?: boolean }) {
    const response = await this.getCurrentSession(options);
    if (response.error) return { error: response.error } as ApiResponse<User>;
    return { data: response.data?.user } as ApiResponse<User>;
  }

  async authorizeModule(module: 'ai' | 'campaigns', clinicId?: number) {
    return this.request<{ allowed: boolean }>(`/subscriptions/modules/${module}/authorize${clinicId ? `?clinic_id=${clinicId}` : ''}`);
  }

  async sendCampaignEmail(campaignId: number, clientId: number, html: string, text: string) {
    return this.request<{ sent: boolean }>(`/campaigns/${campaignId}/deliver-email/${clientId}`, {
      method: 'POST', body: JSON.stringify({ html, text }),
    });
  }

  async getSubscriptionSummary() {
    return this.request<SubscriptionSummary>('/subscriptions/me');
  }

  async createBillingPortalSession() {
    return this.request<{ url: string }>('/subscriptions/portal-session', { method: 'POST', body: '{}' });
  }

  async createClinicSession(data: { clinic_unique_id: string; pin?: string; device_id: string }) {
    return this.request<{ clinic_trust_token: string; token_type: string; clinic: Clinic }>('/auth/clinic/trust', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async createAuthenticatedClinicSession(data: { clinic_id: number; device_id: string }) {
    return this.request<{ clinic_trust_token: string; token_type: string; clinic: Clinic }>('/auth/clinic/trust/authenticated', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async registerStart(data: { email: string; password: string; full_name: string }) {
    return this.request<SetupRequiredPayload>('/auth/register/start', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async registerComplete(data: { setup_token: string; company: any; clinic: any }) {
    return this.request<AuthPayload>('/auth/register/complete', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async loginPassword(data: { identifier: string; password: string; clinic_id?: number; device_id?: string }, clinicTrustToken?: string | null) {
    return this.request<AuthPayload>('/auth/login/password', {
      method: 'POST',
      headers: clinicTrustToken ? { Authorization: `Bearer ${clinicTrustToken}` } : undefined,
      body: JSON.stringify(data),
    });
  }

  async loginQuick(data: { username: string; device_id?: string }, clinicTrustToken: string) {
    return this.request<AuthPayload>('/auth/login/quick', {
      method: 'POST',
      headers: { Authorization: `Bearer ${clinicTrustToken}` },
      body: JSON.stringify(data),
    });
  }

  async loginGoogle(data: {
    access_token: string;
    refresh_token?: string;
    id_token?: string;
    user_id?: number;
    device_id?: string;
    user_info?: any;
  }, clinicTrustToken?: string | null) {
    return this.request<AuthResult>('/auth/login/google', {
      method: 'POST',
      headers: {
        ...(clinicTrustToken ? { Authorization: `Bearer ${clinicTrustToken}` } : {}),
      },
      body: JSON.stringify(data),
    });
  }

  async logout() {
    return this.request('/auth/logout', {
      method: 'POST',
    });
  }

  async getGoogleTokens(_userId?: number) {
    return this.request<{
      connected: boolean;
      email?: string;
      access_token?: string;
      refresh_token?: string;
    }>('/auth/google-tokens');
  }

  // Companies
  async getCompanies() {
    return this.request<Company[]>('/companies/');
  }

  async getCompaniesPublic() {
    return this.request<Company[]>('/companies/public');
  }

  async getCompany(id: number) {
    return this.request<Company>(`/companies/${id}`);
  }

  async createCompany(data: any) {
    return this.request('/companies/', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async createCompanyPublic(data: any) {
    return this.request('/companies/public', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateCompany(id: number, company: any) {
    return this.request<Company>(`/companies/${id}`, {
      method: 'PUT',
      body: JSON.stringify(company),
    });
  }

  async deleteCompany(id: number) {
    return this.request(`/companies/${id}`, {
      method: 'DELETE',
    });
  }

  // Clinics
  async getRecordClinic(id: number) {
    return this.request<Clinic>(`/clinics/record-directory/${id}`);
  }

  async getRecordStaff() {
    return this.request<User[]>('/users/record-directory');
  }

  async getRecordClinics() {
    return this.request<{ id: number; name: string }[]>('/clinics/record-directory');
  }

  async getClinics() {
    return this.request<Clinic[]>('/clinics/');
  }

  async getClinic(id: number) {
    return this.request<Clinic>(`/clinics/${id}`);
  }

  async getClinicByUniqueId(uniqueId: string) {
    return this.request<Clinic>(`/clinics/unique/${uniqueId}`);
  }

  async getClinicsByCompany(companyId: number) {
    return this.request<Clinic[]>(`/clinics/company/${companyId}`);
  }

  async getActiveClinics() {
    return this.request<Clinic[]>('/clinics/active');
  }

  async createClinic(clinic: any) {
    return this.request<Clinic>('/clinics/', {
      method: 'POST',
      body: JSON.stringify(clinic),
    });
  }

  async updateClinic(id: number, clinic: any) {
    return this.request<Clinic>(`/clinics/${id}`, {
      method: 'PUT',
      body: JSON.stringify(clinic),
    });
  }

  async deleteClinic(id: number) {
    return this.request(`/clinics/${id}`, {
      method: 'DELETE',
    });
  }

  // Clinic holidays
  async getClinicHolidays(clinicId: number, year: number) {
    return this.request<CalendarHoliday[]>(`/clinic-holidays/?clinic_id=${clinicId}&year=${year}`);
  }

  async saveClinicHoliday(clinicId: number, data: { holiday_date: string; name: string }) {
    return this.request<CalendarHoliday>(`/clinic-holidays/?clinic_id=${clinicId}`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async deleteClinicHoliday(holidayId: number) {
    return this.request(`/clinic-holidays/${holidayId}`, {
      method: 'DELETE',
    });
  }

  // Users
  async getUsers() {
    return this.request<User[]>('/users/');
  }

  async getUsersForSelect(params?: { clinic_id?: number; include_ceo?: boolean }) {
    const u = new URLSearchParams()
    if (params?.clinic_id !== undefined) u.append('clinic_id', String(params.clinic_id))
    if (params?.include_ceo !== undefined) u.append('include_ceo', String(params.include_ceo))
    const qs = u.toString()
    return this.request<Array<Pick<User,'id'|'full_name'|'username'|'role_level'|'clinic_id'|'email'|'phone'|'is_active'>>>('/users/select' + (qs ? `?${qs}` : ''))
  }

  async getUser(id: number) {
    return this.request<User>(`/users/${id}`);
  }

  async getUserByUsername(username: string) {
    return this.request<User>(`/users/username/${username}`);
  }

  async getUserByUsernamePublic(username: string) {
    return this.request<User>(`/users/username/${username}/public`);
  }

  async getUserByEmailPublic(email: string) {
    return this.request<User>(`/users/email/${encodeURIComponent(email)}/public`);
  }

  async getUsersByClinic(clinicId: number) {
    return this.request<User[]>(`/users/clinic/${clinicId}`);
  }

  async getUsersByClinicPublic(clinicId: number) {
    return this.request<User[]>(`/users/clinic/${clinicId}/public`);
  }

  async getUsersByCompany(companyId: number) {
    return this.request<User[]>(`/users/company/${companyId}`);
  }

  async createUser(data: any) {
    return this.request('/users/', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async createUserPublic(data: any) {
    return this.request('/users/public', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateUser(id: number, user: any) {
    return this.request<User>(`/users/${id}`, {
      method: 'PUT',
      body: JSON.stringify(user),
    });
  }

  async deleteUser(id: number) {
    return this.request(`/users/${id}`, {
      method: 'DELETE',
    });
  }

  async connectGoogleAccount(userId: number, googleEmail: string, accessToken: string, refreshToken: string) {
    return this.request(`/users/${userId}/google-connect`, {
      method: 'POST',
      body: JSON.stringify({ googleEmail, accessToken, refreshToken }),
    });
  }

  async disconnectGoogleAccount(userId: number) {
    return this.request(`/users/${userId}/google-disconnect`, {
      method: 'DELETE',
    });
  }

  // Clients
  async getClients(clinicId?: number) {
    const url = clinicId ? `/clients/?clinic_id=${clinicId}` : '/clients/';
    return this.request<Client[]>(url);
  }

  async getClientsPaginated(
    clinicId?: number,
    options?: { limit?: number; offset?: number; order?: string; q?: string; gender?: string; columnFilters?: string; nationalIdExact?: string; excludeClientId?: number; allClinics?: boolean; includeTotal?: boolean; countOnly?: boolean; clientFields?: ClientSearchFields }
  ) {
    const params = new URLSearchParams();
    if (options?.nationalIdExact !== undefined) params.append('national_id_exact', options.nationalIdExact);
    if (options?.excludeClientId !== undefined) params.append('exclude_client_id', String(options.excludeClientId));
    if (options?.allClinics) params.append('all_clinics', 'true');
    else if (clinicId) params.append('clinic_id', clinicId.toString());
    if (options?.limit !== undefined) params.append('limit', String(options.limit));
    if (options?.offset !== undefined) params.append('offset', String(options.offset));
    if (options?.order) params.append('order', options.order);
    if (options?.q) params.append('search', options.q);
    appendClientSearchParams(params, options?.clientFields);
    if (options?.gender && options.gender !== 'all') params.append('gender', options.gender);
    if (options?.includeTotal === false) params.append('include_total', 'false');
    if (options?.columnFilters) params.append('filters', options.columnFilters);
    if (options?.countOnly) params.append('count_only', 'true');
    const qs = params.toString();
    return this.request<{ items: Client[]; total: number | null; has_more: boolean }>(`/clients/paginated${qs ? `?${qs}` : ''}`);
  }

  async getRecentClients(clinicId?: number, limit: number = 10) {
    const params = new URLSearchParams();
    if (clinicId) params.append('clinic_id', String(clinicId));
    params.append('limit', String(limit));
    const qs = params.toString();
    return this.request<RecentClientVisit[]>(`/clients/recent${qs ? `?${qs}` : ''}`);
  }

  async markClientVisited(clientId: number, clinicId?: number) {
    return this.request<{ success: boolean; visited_at: string }>(`/clients/${clientId}/recent-visit${clinicId ? `?clinic_id=${clinicId}` : ""}`, {
      method: 'POST',
    });
  }

  /** A POST, so names, phones and ID numbers stay out of URLs. It changes nothing. */
  async findClientDuplicates(candidate: Partial<Client>, excludeClientId?: number) {
    const { first_name, last_name, national_id, phone_mobile, phone_home, phone_work, additional_phone, email } = candidate;
    return this.request<{ items: ClientDuplicate[] }>('/clients/duplicates', {
      method: 'POST',
      body: JSON.stringify({ first_name, last_name, national_id, phone_mobile, phone_home, phone_work, additional_phone, email, exclude_client_id: excludeClientId }),
    });
  }

  async getClientDuplicateGroups(limit: number, offset: number) {
    return this.request<{ items: ClientDuplicateGroup[]; total: number; has_more: boolean }>(`/clients/duplicate-groups?limit=${limit}&offset=${offset}`);
  }

  async previewClientMerge(canonicalClientId: number, duplicateClientIds: number[]) {
    const params = new URLSearchParams({ canonical_client_id: String(canonicalClientId) });
    duplicateClientIds.forEach((id) => params.append('duplicate_client_ids', String(id)));
    return this.request<ClientMergePreview>(`/clients/merge-preview?${params}`);
  }

  async mergeClients(canonicalClientId: number, duplicateClientIds: number[], fieldChoices: MergeChoices) {
    return this.request<ClientMergeResult>('/clients/merge', {
      method: 'POST',
      body: JSON.stringify({
        canonical_client_id: canonicalClientId,
        duplicate_client_ids: duplicateClientIds,
        field_choices: fieldChoices,
      }),
    });
  }

  // Referrals pagination
  async getReferralsPaginated(clinicId?: number, options?: { limit?: number; offset?: number; order?: string; q?: string; urgencyLevel?: string; referralType?: string; columnFilters?: string; includeTotal?: boolean; countOnly?: boolean; clientFields?: ClientSearchFields }) {
    const params = new URLSearchParams();
    if (clinicId) params.append('clinic_id', clinicId.toString());
    if (options?.limit !== undefined) params.append('limit', String(options.limit));
    if (options?.offset !== undefined) params.append('offset', String(options.offset));
    if (options?.order) params.append('order', options.order);
    if (options?.q) params.append('search', options.q);
    appendClientSearchParams(params, options?.clientFields);
    if (options?.urgencyLevel && options.urgencyLevel !== 'all') params.append('urgency_level', options.urgencyLevel);
    if (options?.referralType && options.referralType !== 'all') params.append('type', options.referralType);
    if (options?.columnFilters) params.append('filters', options.columnFilters);
    if (options?.includeTotal === false) params.append('include_total', 'false');
    if (options?.countOnly) params.append('count_only', 'true');
    const qs = params.toString();
    return this.request<{ items: any[]; total: number | null; has_more: boolean }>(`/referrals/paginated${qs ? `?${qs}` : ''}`);
  }

  // Orders pagination
  async getOrdersPaginated(clinicId?: number, options?: { limit?: number; offset?: number; order?: string; q?: string; kind?: string; status?: string; includeTotal?: boolean; countOnly?: boolean; columnFilters?: string }) {
    const params = new URLSearchParams();
    if (clinicId) params.append('clinic_id', clinicId.toString());
    if (options?.limit !== undefined) params.append('limit', String(options.limit));
    if (options?.offset !== undefined) params.append('offset', String(options.offset));
    if (options?.order) params.append('order', options.order);
    if (options?.q) params.append('search', options.q);
    if (options?.kind && options.kind !== 'all') params.append('kind', options.kind);
    if (options?.status && options.status !== 'all') params.append('status', options.status);
    if (options?.includeTotal === false) params.append('include_total', 'false');
    if (options?.countOnly) params.append('count_only', 'true');
    if (options?.columnFilters) params.append('filters', options.columnFilters);
    const qs = params.toString();
    return this.request<{ items: any[]; total: number | null; has_more: boolean }>(`/orders/paginated${qs ? `?${qs}` : ''}`);
  }

  // Files pagination
  async getFilesPaginated(clinicId?: number, options?: { limit?: number; offset?: number; order?: string; q?: string; fileCategory?: string; columnFilters?: string; includeTotal?: boolean; countOnly?: boolean; clientFields?: ClientSearchFields }) {
    const params = new URLSearchParams();
    if (clinicId) params.append('clinic_id', clinicId.toString());
    if (options?.limit !== undefined) params.append('limit', String(options.limit));
    if (options?.offset !== undefined) params.append('offset', String(options.offset));
    if (options?.order) params.append('order', options.order);
    if (options?.q) params.append('search', options.q);
    appendClientSearchParams(params, options?.clientFields);
    if (options?.fileCategory && options.fileCategory !== 'all') params.append('file_category', options.fileCategory);
    if (options?.includeTotal === false) params.append('include_total', 'false');
    if (options?.columnFilters) params.append('filters', options.columnFilters);
    if (options?.countOnly) params.append('count_only', 'true');
    const qs = params.toString();
    return this.request<{ items: any[]; total: number | null; has_more: boolean }>(`/files/paginated${qs ? `?${qs}` : ''}`);
  }

  // Appointments pagination
  async getAppointmentsPaginated(clinicId?: number, options?: { limit?: number; offset?: number; order?: string; q?: string; dateScope?: string; examName?: string; columnFilters?: string; includeTotal?: boolean; countOnly?: boolean; clientFields?: ClientSearchFields }) {
    const params = new URLSearchParams();
    if (clinicId) params.append('clinic_id', clinicId.toString());
    if (options?.limit !== undefined) params.append('limit', String(options.limit));
    if (options?.offset !== undefined) params.append('offset', String(options.offset));
    if (options?.order) params.append('order', options.order);
    if (options?.q) params.append('search', options.q);
    appendClientSearchParams(params, options?.clientFields);
    if (options?.dateScope && options.dateScope !== 'all') params.append('date_scope', options.dateScope);
    if (options?.examName && options.examName !== 'all') params.append('exam_name', options.examName);
    if (options?.includeTotal === false) params.append('include_total', 'false');
    if (options?.columnFilters) params.append('filters', options.columnFilters);
    if (options?.countOnly) params.append('count_only', 'true');
    const qs = params.toString();
    return this.request<{ items: any[]; total: number | null; has_more: boolean }>(`/appointments/paginated${qs ? `?${qs}` : ''}`);
  }

  // Families pagination
  async getFamiliesPaginated(clinicId?: number, options?: { limit?: number; offset?: number; order?: string; search?: string; columnFilters?: string; includeTotal?: boolean; countOnly?: boolean }, companyId?: number) {
    const params = new URLSearchParams();
    if (clinicId) params.append('clinic_id', clinicId.toString());
    if (companyId) params.append('company_id', companyId.toString());
    if (options?.limit !== undefined) params.append('limit', String(options.limit));
    if (options?.offset !== undefined) params.append('offset', String(options.offset));
    if (options?.order) params.append('order', options.order);
    if (options?.search) params.append('search', options.search);
    if (options?.includeTotal === false) params.append('include_total', 'false');
    if (options?.columnFilters) params.append('filters', options.columnFilters);
    if (options?.countOnly) params.append('count_only', 'true');
    
    return this.request<{ items: (Family & { clients?: Client[] })[]; total: number | null; has_more: boolean }>(
      `/families/paginated?${params.toString()}`
    );
  }

  // Users pagination
  async getUsersPaginated(options?: {
    limit?: number
    offset?: number
    order?: string
    q?: string
    roleLevel?: number
    clinic_id?: number
    columnFilters?: string
    includeTotal?: boolean
    countOnly?: boolean
  }) {
    const params = new URLSearchParams();
    if (options?.limit !== undefined) params.append('limit', String(options.limit));
    if (options?.offset !== undefined) params.append('offset', String(options.offset));
    if (options?.order) params.append('order', options.order);
    if (options?.q) params.append('search', options.q);
    if (options?.roleLevel !== undefined) params.append('role_level', String(options.roleLevel));
    if (options?.clinic_id) params.append('clinic_id', options.clinic_id.toString());
    if (options?.includeTotal === false) params.append('include_total', 'false');
    if (options?.columnFilters) params.append('filters', options.columnFilters);
    if (options?.countOnly) params.append('count_only', 'true');
    
    const qs = params.toString();
    return this.request<{ items: User[]; total: number | null; has_more: boolean }>(`/users/paginated${qs ? `?${qs}` : ''}`);
  }

  async getClient(id: number, options?: RequestInit) {
    return this.request<Client>(`/clients/${id}`, options);
  }

  async getClientExamDates(id: number) {
    return this.request<{ first_exam_date: string | null; last_exam_date: string | null }>(`/clients/${id}/exam-dates`);
  }

  async getClientsLastExamDates(ids: number[]) {
    const params = new URLSearchParams();
    ids.forEach((id) => params.append("ids", String(id)));
    return this.request<Record<string, string>>(`/clients/last-exam-dates?${params}`);
  }

  async getClientOrdersContext(id: number) {
    return this.request<ClientOrdersContext>(`/clients/${id}/orders-context`);
  }

  async createClient(client: any, requestKey?: string) {
    return this.request<Client>('/clients/', {
      method: 'POST',
      headers: requestKeyHeader(requestKey),
      body: JSON.stringify(client),
    });
  }

  async saveOffersAnswer(id: number, accepts: boolean) {
    return this.request<Client>(`/clients/${id}/offers-answer`, { method: 'PUT', body: JSON.stringify({ accepts }) });
  }

  async updateClient(id: number, client: any) {
    return this.request<Client>(`/clients/${id}`, {
      method: 'PUT',
      body: JSON.stringify(client),
    });
  }

  async deleteClient(id: number) {
    const capabilities = await this.orderGroupRequest<{available: boolean}>("/capabilities");
    if (capabilities.data?.available) return this.orderGroupRequest(`/client/${id}`, {method: "DELETE"});
    return this.request(`/clients/${id}`, {
      method: 'DELETE',
    });
  }

  async getTrash(options?: {
    clinicId?: number
    entityType?: string
    deletedByUserId?: number
    deletedFrom?: string
    deletedTo?: string
    search?: string
    limit?: number
    offset?: number
  }) {
    const params = new URLSearchParams();
    if (options?.clinicId) params.set("clinic_id", String(options.clinicId))
    if (options?.entityType) params.set("entity_type", options.entityType)
    if (options?.deletedByUserId) params.set("deleted_by_user_id", String(options.deletedByUserId))
    if (options?.deletedFrom) params.set("deleted_from", options.deletedFrom)
    if (options?.deletedTo) params.set("deleted_to", options.deletedTo)
    if (options?.search) params.set("search", options.search)
    params.set("limit", String(options?.limit ?? 25))
    params.set("offset", String(options?.offset ?? 0))
    return this.request<TrashPage>(`/trash?${params.toString()}`)
  }

  async getTrashCounts(options?: {
    clinicId?: number
    deletedByUserId?: number
    deletedFrom?: string
    deletedTo?: string
    search?: string
  }) {
    const params = new URLSearchParams();
    if (options?.clinicId) params.set("clinic_id", String(options.clinicId))
    if (options?.deletedByUserId) params.set("deleted_by_user_id", String(options.deletedByUserId))
    if (options?.deletedFrom) params.set("deleted_from", options.deletedFrom)
    if (options?.deletedTo) params.set("deleted_to", options.deletedTo)
    if (options?.search) params.set("search", options.search)
    return this.request<TrashCounts>(`/trash/counts?${params.toString()}`)
  }

  async getTrashItem(id: number) {
    return this.request<TrashItem>(`/trash/${id}`)
  }

  async restoreTrashItem(id: number) {
    const capabilities = await this.orderGroupRequest<{available: boolean}>("/capabilities");
    if (capabilities.data?.available) return this.orderGroupRequest<{ trash_item_id: number; status: string; restored: Array<{type: string; id: number}>; warnings: Array<{code: string}> }>(`/restore/${id}`, {method: "POST"});
    return this.request<{ trash_item_id: number; status: string; restored: Array<{ type: string; id: number }>; warnings: Array<{ code: string }> }>(`/trash/${id}/restore`, { method: "POST" })
  }

  async permanentlyDeleteTrashItem(id: number) {
    return this.request<{ trash_item_id: number; status: string }>(`/trash/${id}`, { method: "DELETE" })
  }

  async retryTrashItem(id: number) {
    return this.request<{ retried: number }>(`/trash/${id}/retry`, { method: "POST" })
  }

  async getTrashFilePreview(itemId: number, fileId: number) {
    return this.request<{ url: string }>(`/trash/${itemId}/files/${fileId}/preview`)
  }

  async updateClientUpdatedDate(clientId: number) {
    return this.request(`/clients/${clientId}/update-date`, {
      method: 'PUT',
    });
  }

  async updateClientAiStates(clientId: number, aiStates: { [key: string]: string }) {
    return this.request(`/clients/${clientId}/ai-states`, {
      method: 'PUT',
      body: JSON.stringify(aiStates),
    });
  }

  async updateClientAiPartState(clientId: number, part: string, aiPartState: string) {
    const url = `/clients/${clientId}/ai-part-state?part=${encodeURIComponent(part)}&ai_part_state=${encodeURIComponent(aiPartState)}`;
    return this.request(url, {
      method: 'PUT',
    });
  }

  async getAllClientDataForAi(clientId: number) {
    return this.request(`/clients/${clientId}/all-data-for-ai`);
  }

  // Families
  async getFamilies(clinicId?: number) {
    const url = clinicId ? `/families/?clinic_id=${clinicId}` : '/families/';
    return this.request<Family[]>(url);
  }

  async getFamily(id: number) {
    return this.request<Family>(`/families/${id}`);
  }

  async createFamily(family: any, requestKey?: string) {
    return this.request<Family>('/families/', {
      method: 'POST',
      headers: requestKeyHeader(requestKey),
      body: JSON.stringify(family),
    });
  }

  async updateFamily(id: number, family: any) {
    return this.request<Family>(`/families/${id}`, {
      method: 'PUT',
      body: JSON.stringify(family),
    });
  }

  async deleteFamily(id: number) {
    return this.request(`/families/${id}`, {
      method: 'DELETE',
    });
  }

  async getFamilyMembers(familyId: number) {
    return this.request<Client[]>(`/families/${familyId}/members`);
  }

  async addClientToFamily(clientId: number, familyId: number, role: string) {
    const params = new URLSearchParams({ client_id: String(clientId), role });
    return this.request(`/families/${familyId}/add-client?${params.toString()}`, {
      method: 'POST',
    });
  }

  async removeClientFromFamily(clientId: number, familyId: number) {
    return this.request(`/families/${familyId}/remove-client/${clientId}`, {
      method: 'DELETE',
    });
  }

  // Exams
  async getExams(type?: string, clinicId?: number) {
    const params = new URLSearchParams();
    if (type) params.append('type', type);
    if (clinicId) params.append('clinic_id', clinicId.toString());
    const url = `/exams/${params.toString() ? '?' + params.toString() : ''}`;
    return this.request<OpticalExam[]>(url);
  }

  async getExam(id: number) {
    return this.request<OpticalExam>(`/exams/${id}`);
  }

  async getExamsByClient(clientId: number, type?: string) {
    const url = type ? `/exams/client/${clientId}?type=${type}` : `/exams/client/${clientId}`;
    return this.request<OpticalExam[]>(url);
  }

  async saveExamWorkspace(id: number | undefined, payload: unknown, creationKey: string) {
    return this.request(id ? `/exams/${id}/workspace` : '/exams/workspace', {
      method: id ? 'PATCH' : 'POST',
      headers: { ...EXAM_WRITE_HEADERS, ...(!id ? { 'Idempotency-Key': creationKey } : {}) },
      body: JSON.stringify(payload),
    });
  }

  async createExam(exam: any) {
    return this.request<OpticalExam>('/exams/', {
      method: 'POST',
      body: JSON.stringify(exam),
    });
  }

  async updateExam(id: number, exam: any) {
    return this.request<OpticalExam>(`/exams/${id}`, {
      method: 'PUT',
      body: JSON.stringify(exam),
    });
  }

  async deleteExam(id: number) {
    return this.request(`/exams/${id}`, {
      method: 'DELETE',
    });
  }

  async getEnrichedExams(type?: string, clinicId?: number, options?: { limit?: number; offset?: number; order?: string; q?: string; testName?: string; columnFilters?: string; includeTotal?: boolean; countOnly?: boolean; clientFields?: ClientSearchFields }) {
    const params = new URLSearchParams();
    if (type) params.append('type', type);
    if (clinicId) params.append('clinic_id', clinicId.toString());
    if (options?.limit !== undefined) params.append('limit', String(options.limit));
    if (options?.offset !== undefined) params.append('offset', String(options.offset));
    if (options?.order) params.append('order', options.order);
    if (options?.q) params.append('search', options.q);
    appendClientSearchParams(params, options?.clientFields);
    if (options?.testName && options.testName !== 'all') params.append('test_name', options.testName);
    if (options?.includeTotal === false) params.append('include_total', 'false');
    if (options?.columnFilters) params.append('filters', options.columnFilters);
    if (options?.countOnly) params.append('count_only', 'true');
    const queryString = params.toString();
    const url = `/exams/enriched${queryString ? `?${queryString}` : ''}`;
    return this.request<{ items: any[]; total: number }>(url);
  }

  async getExamTestNames(type?: string, clinicId?: number) {
    const params = new URLSearchParams();
    if (type) params.append('type', type);
    if (clinicId) params.append('clinic_id', clinicId.toString());
    const queryString = params.toString();
    return this.request<string[]>(`/exams/test-names${queryString ? `?${queryString}` : ''}`);
  }

  // Exam Layouts
  async getExamLayouts(clinicId?: number, activeOnly = false) {
    const params = new URLSearchParams();
    if (clinicId) params.append('clinic_id', clinicId.toString());
    if (activeOnly) params.set('active_only', 'true');
    const url = `/exam-layouts/${params.toString() ? '?' + params.toString() : ''}`;
    return this.request<ExamLayout[]>(url);
  }

  async getExamLayout(id: number) {
    return this.request<ExamLayout>(`/exam-layouts/${id}`);
  }

  async getDefaultExamLayouts(clinicId?: number, type?: string) {
    const params = new URLSearchParams();
    if (clinicId) params.append('clinic_id', clinicId.toString());
    if (type) params.append('type', type);
    const url = `/exam-layouts/defaults${params.toString() ? '?' + params.toString() : ''}`;
    return this.request<ExamLayout[]>(url);
  }

  async getLayoutsByExam(examId: number) {
    return this.request<ExamLayout[]>(`/exam-layouts/exam/${examId}`);
  }

  async createExamLayout(layout: any) {
    return this.request<ExamLayout>('/exam-layouts/', {
      method: 'POST',
      body: JSON.stringify(layout),
    });
  }

  async updateExamLayout(id: number, layout: any) {
    return this.request<ExamLayout>(`/exam-layouts/${id}`, {
      method: 'PUT',
      body: JSON.stringify(layout),
    });
  }

  async getExamLayoutActivations() {
    return this.request<ExamLayoutActivations>('/exam-layouts/activations');
  }

  async setExamLayoutActivation(id: number, clinicId: number, active: boolean) {
    return this.request<ExamLayout>(`/exam-layouts/${id}/activation`, {
      method: 'PUT',
      body: JSON.stringify({ clinic_id: clinicId, is_active: active }),
    });
  }

  async deleteExamLayout(id: number) {
    return this.request(`/exam-layouts/${id}`, {
      method: 'DELETE',
    });
  }

  async reorderExamLayouts(data: { clinic_id?: number; items: Array<{ id: number; sort_index: number; parent_layout_id?: number | null }> }) {
    return this.request<ExamLayout[]>('/exam-layouts/reorder', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async createExamLayoutGroup(data: { clinic_id?: number; name: string; layout_ids: number[] }) {
    return this.request<ExamLayout>('/exam-layouts/groups', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async bulkDeleteExamLayouts(data: { clinic_id?: number; layout_ids: number[] }) {
    return this.request<ExamLayout[]>('/exam-layouts/bulk-delete', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  // Exam Layout Instances
  async getExamLayoutInstances(examId: number) {
    return this.request<ExamLayoutInstance[]>(`/exam-layouts/instances/exam/${examId}`);
  }

  async getActiveExamLayoutInstance(examId: number) {
    return this.request<ExamLayoutInstance>(`/exam-layouts/instances/exam/${examId}/active`);
  }

  async createExamLayoutInstance(instance: any) {
    return this.request<ExamLayoutInstance>('/exam-layouts/instances', {
      method: 'POST',
      body: JSON.stringify(instance),
    });
  }

  async updateExamLayoutInstance(id: number, instance: any) {
    return this.request<ExamLayoutInstance>(`/exam-layouts/instances/${id}`, {
      method: 'PUT',
      headers: EXAM_WRITE_HEADERS,
      body: JSON.stringify(instance),
    });
  }

  async reorderExamLayoutInstances(examId: number, items: { id: number; order: number }[]) {
    return this.request<{ updated: number }>(`/exam-layouts/instances/reorder`, {
      method: 'POST',
      body: JSON.stringify({
        exam_id: examId,
        items,
      }),
    });
  }

  async deleteExamLayoutInstance(id: number) {
    return this.request(`/exam-layouts/instances/${id}`, {
      method: 'DELETE',
    });
  }

  async setActiveExamLayoutInstance(examId: number, layoutInstanceId: number) {
    return this.request(`/exam-layouts/instances/exam/${examId}/set-active/${layoutInstanceId}`, {
      method: 'POST',
    });
  }



  // Appointments
  async getAppointments(clinicId?: number) {
    const url = clinicId ? `/appointments/?clinic_id=${clinicId}` : '/appointments/';
    return this.request<Appointment[]>(url);
  }

  async getAppointment(id: number) {
    return this.request<Appointment>(`/appointments/${id}`);
  }

  async getAppointmentsByClient(clientId: number) {
    return this.request<Appointment[]>(`/appointments/client/${clientId}`);
  }

  async getAppointmentsByUser(userId: number) {
    return this.request<Appointment[]>(`/appointments/user/${userId}`);
  }

  async getCompanyAppointmentsStats(companyId: number) {
    return this.request(`/appointments/stats/company/${companyId}`);
  }

  async createAppointment(appointment: any, requestKey?: string) {
    return this.request<Appointment>('/appointments/', {
      method: 'POST',
      headers: requestKeyHeader(requestKey),
      body: JSON.stringify(appointment),
    });
  }

  /** A new client and their first appointment, stored together or not at all. */
  async createAppointmentWithClient(payload: { client: any; appointment: any }, requestKey: string) {
    return this.request<{ client: Client; appointment: Appointment }>('/appointments/with-client', {
      method: 'POST',
      headers: requestKeyHeader(requestKey),
      body: JSON.stringify(payload),
    });
  }

  async updateAppointment(id: number, appointment: any) {
    return this.request<Appointment>(`/appointments/${id}`, {
      method: 'PUT',
      body: JSON.stringify(appointment),
    });
  }

  async updateAppointmentStatus(id: number, status: { confirmed?: boolean | null; arrived?: boolean | null }) {
    return this.request<Appointment>(`/appointments/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify(status),
    });
  }

  async deleteAppointment(id: number) {
    return this.request(`/appointments/${id}`, {
      method: 'DELETE',
    });
  }

  async updateAppointmentGoogleEventId(appointmentId: number, googleEventId: string | null) {
    // Backend endpoint is /appointments/{id}/google-event-id and expects 'google_event_id'
    const param = googleEventId ? encodeURIComponent(googleEventId) : ''
    const url = `/appointments/${appointmentId}/google-event-id?google_event_id=${param}`
    return this.request(url, {
      method: 'PUT',
    });
  }

  // Files
  async getFiles(clinicId?: number) {
    const url = clinicId ? `/files/?clinic_id=${clinicId}` : '/files/';
    return this.request<File[]>(url);
  }

  async getFile(id: number) {
    return this.request<File>(`/files/${id}`);
  }

  async getFileDownloadUrl(id: number) {
    return this.request<{ url: string }>(`/files/${id}/download-url`);
  }

  async getFilesByClient(clientId: number) {
    return this.request<File[]>(`/files/client/${clientId}`);
  }

  async createFile(payload: any, requestKey?: string) {
    const isFormData = typeof FormData !== 'undefined' && payload instanceof FormData;
    return this.request<File>('/files/', {
      method: 'POST',
      headers: requestKeyHeader(requestKey),
      body: isFormData ? payload : JSON.stringify(payload),
    });
  }

  async updateFile(id: number, file: any) {
    return this.request<File>(`/files/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(file),
    });
  }

  async deleteFile(id: number) {
    return this.request(`/files/${id}`, {
      method: 'DELETE',
    });
  }

  // Medical Logs
  async getMedicalLogs(clinicId?: number) {
    const url = clinicId ? `/medical-logs/?clinic_id=${clinicId}` : '/medical-logs/';
    return this.request<MedicalLog[]>(url);
  }

  async getMedicalLog(id: number) {
    return this.request<MedicalLog>(`/medical-logs/${id}`);
  }

  async getMedicalLogsByClient(clientId: number) {
    return this.request<MedicalLog[]>(`/medical-logs/client/${clientId}`);
  }

  async createMedicalLog(log: any, requestKey?: string) {
    return this.request<MedicalLog>('/medical-logs/', {
      method: 'POST',
      headers: requestKeyHeader(requestKey),
      body: JSON.stringify(log),
    });
  }

  async updateMedicalLog(id: number, log: any) {
    return this.request<MedicalLog>(`/medical-logs/${id}`, {
      method: 'PUT',
      body: JSON.stringify(log),
    });
  }

  async deleteMedicalLog(id: number) {
    return this.request(`/medical-logs/${id}`, {
      method: 'DELETE',
    });
  }

  // Orders
  async getOrders(clinicId?: number) {
    const url = clinicId ? `/orders/?clinic_id=${clinicId}` : '/orders/';
    return this.request<Order[]>(url);
  }

  async getNextBagNumber(clinicId?: number) {
    const url = clinicId ? `/orders/next-bag-number?clinic_id=${clinicId}` : '/orders/next-bag-number';
    return this.request<{ next_bag_number: string }>(url);
  }

  async getOrder(id: number) {
    return this.request<Order>(`/orders/${id}`);
  }

  async getOrdersByClient(clientId: number) {
    return this.request<Order[]>(`/orders/client/${clientId}`);
  }

  async createOrder(order: any) {
    return this.request<Order>('/orders/', {
      method: 'POST',
      body: JSON.stringify(order),
    });
  }

  async updateOrder(id: number, order: any) {
    return this.request<Order>(`/orders/${id}`, {
      method: 'PUT',
      body: JSON.stringify(order),
    });
  }

  async upsertOrderFull(payload: any) {
    return this.request(`/orders/upsert-full`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async deleteOrder(id: number) {
    return this.request(`/orders/${id}`, {
      method: 'DELETE',
    });
  }

  // Contact Lens Orders
  async getContactLensOrders(clinicId?: number) {
    const url = clinicId ? `/contact-lens-orders/?clinic_id=${clinicId}` : '/contact-lens-orders/';
    return this.request<ContactLensOrderEntity[]>(url);
  }

  async getContactLensOrder(id: number) {
    return this.request<ContactLensOrderEntity>(`/contact-lens-orders/${id}`);
  }

  async getContactLensOrdersByClient(clientId: number) {
    return this.request<ContactLensOrderEntity[]>(`/contact-lens-orders/client/${clientId}`);
  }

  async createContactLensOrder(order: any) {
    return this.request<ContactLensOrderEntity>('/contact-lens-orders/', {
      method: 'POST',
      body: JSON.stringify(order),
    });
  }

  async updateContactLensOrder(id: number, order: any) {
    return this.request<ContactLensOrderEntity>(`/contact-lens-orders/${id}`, {
      method: 'PUT',
      body: JSON.stringify(order),
    });
  }

  async deleteContactLensOrder(id: number) {
    return this.request(`/contact-lens-orders/${id}`, {
      method: 'DELETE',
    });
  }

  async upsertContactLensOrderFull(payload: any) {
    return this.request(`/contact-lens-orders/upsert-full`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  // Inventory and catalog
  async getInventoryVariants(
    clinicId: number,
    options?: {
      category?: "frame" | "contact_lens" | "spectacle_lens";
      orderId?: number;
      orderKind?: "regular" | "contact";
      search?: string;
      barcode?: string;
      includeArchived?: boolean;
      stockableOnly?: boolean;
      /** Only the first matches, instead of every page. */
      limit?: number;
    },
  ) {
    const params = new URLSearchParams({ clinic_id: String(clinicId) });
    if (options?.limit) params.set("limit", String(options.limit));
    if (options?.orderId) { params.set("order_id", String(options.orderId)); params.set("order_kind", options.orderKind ?? "regular"); }
    if (options?.category) params.set("category", options.category);
    if (options?.search) params.set("search", options.search);
    if (options?.barcode) params.set("barcode", options.barcode);
    if (options?.includeArchived) params.set("include_archived", "true");
    if (options?.stockableOnly) params.set("stockable_only", "true");
    const items: CatalogVariant[] = [];
    for (let offset = 0; ; offset += 500) {
      params.set("offset", String(offset));
      const response = await this.request<{ items: CatalogVariant[]; total: number; clinic_id: number; has_more?: boolean }>("/inventory/variants?" + params.toString());
      if (response.error || !response.data) return response;
      items.push(...response.data.items);
      if (!response.data.has_more || options?.limit) return { ...response, data: { ...response.data, items, total: items.length } };
    }
  }

  async getInventorySummary(clinicId: number) {
    return this.request<Record<string, number>>(
      "/inventory/summary?clinic_id=" + clinicId,
    );
  }

  async createCatalogEntry(payload: any) {
    return this.request<CatalogVariant>("/inventory/catalog", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async updateCatalogProduct(productId: number, payload: any) {
    return this.request("/inventory/products/" + productId, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  }

  async updateCatalogVariant(variantId: number, payload: any) {
    return this.request<CatalogVariant>("/inventory/variants/" + variantId, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  }

  async updateCatalogEntry(variantId: number, payload: any) {
    return this.request<CatalogVariant>("/inventory/catalog/" + variantId, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  }

  async archiveCatalogVariant(variantId: number, restore = false) {
    return this.request<CatalogVariant>(
      "/inventory/variants/" + variantId + "/archive?restore=" + restore,
      { method: "POST" },
    );
  }

  async adjustInventoryBalance(variantId: number, payload: any) {
    return this.request("/inventory/balances/" + variantId + "/adjust", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async updateInventoryPolicy(variantId: number, payload: any) {
    return this.request("/inventory/balances/" + variantId + "/policy", {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  }

  async submitInventoryCount(payload: any) {
    return this.request("/inventory/counts", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async getInventoryMovements(clinicId: number, variantId?: number) {
    const params = new URLSearchParams({ clinic_id: String(clinicId) });
    if (variantId) params.set("variant_id", String(variantId));
    return this.request<{ items: InventoryMovement[] }>(
      "/inventory/movements?" + params.toString(),
    );
  }

  async getOrderInventoryAllocations(kind: "regular" | "contact", orderId: number) {
    return this.request<{ items: InventorySelection[] }>(
      "/inventory/orders/" + kind + "/" + orderId + "/allocations",
    );
  }

  async getInventorySettings() {
    return this.request<{
      default_reorder_point: number;
      default_target_quantity: number;
      discovery_intro_acknowledged: boolean;
      should_offer_discovery: boolean;
      existing_order_count: number;
    }>("/inventory/settings");
  }

  async acknowledgeInventoryDiscovery() {
    return this.request("/inventory/settings/acknowledge-discovery", {
      method: "POST",
    });
  }

  async previewInventoryDiscovery() {
    return this.request<{
      candidates: DiscoveryCandidate[];
      summary: Record<string, number>;
    }>("/inventory/discovery/preview", { method: "POST" });
  }

  async startInventoryDiscoveryRun() {
    return this.request<DiscoveryRun>("/inventory/discovery/runs", {
      method: "POST",
    });
  }

  async getLatestInventoryDiscoveryRun() {
    return this.request<{ run: DiscoveryRun | null }>(
      "/inventory/discovery/runs/latest",
    );
  }

  async getInventoryDiscoveryRun(runId: number) {
    return this.request<DiscoveryRun>(`/inventory/discovery/runs/${runId}`);
  }

  async getInventoryDiscoveryCandidates(
    runId: number,
    page: number,
    limit: number,
  ) {
    return this.request<DiscoveryCandidatePage>(
      `/inventory/discovery/runs/${runId}/candidates?page=${page}&limit=${limit}`,
    );
  }

  async updateInventoryDiscoveryCandidate(
    runId: number,
    candidateId: number,
    payload: Pick<DiscoveryCandidate, "selected" | "product" | "attributes">,
  ) {
    return this.request<DiscoveryCandidate>(
      `/inventory/discovery/runs/${runId}/candidates/${candidateId}`,
      { method: "PATCH", body: JSON.stringify(payload) },
    );
  }

  async setInventoryDiscoveryCandidatesSelection(
    runId: number,
    candidateIds: number[],
    selected: boolean,
  ) {
    return this.request<{ selected_count: number }>(
      `/inventory/discovery/runs/${runId}/candidates/selection`,
      {
        method: "POST",
        body: JSON.stringify({ candidate_ids: candidateIds, selected }),
      },
    );
  }

  async confirmInventoryDiscoveryRun(
    runId: number,
    mode: "selected" | "all_ready",
  ) {
    return this.request<DiscoveryRun>(
      `/inventory/discovery/runs/${runId}/confirm`,
      { method: "POST", body: JSON.stringify({ mode }) },
    );
  }

  async confirmInventoryDiscovery(candidates: DiscoveryCandidate[]) {
    return this.request("/inventory/discovery/confirm", {
      method: "POST",
      body: JSON.stringify({ candidates }),
    });
  }

  async previewInventoryImportFile(file: globalThis.File, worksheet?: string) {
    const form = new FormData();
    form.append('file', file);
    if (worksheet !== undefined) form.append('worksheet', worksheet);
    return this.request<InventoryImportPreview>('/inventory/import/preview-file', { method: 'POST', body: form });
  }

  async previewInventoryImport(csvText: string) {
    return this.request<any>("/inventory/import/preview", {
      method: "POST",
      body: JSON.stringify({ csv_text: csvText }),
    });
  }

  async commitInventoryImport(clinicId: number, rows: InventoryImportRow[], importId: string) {
    return this.request<{ created: number; skipped: number; validation_errors: { row_number: number; errors: string[]; error_details?: ImportDiagnostic[] }[] }>("/inventory/import/commit", {
      method: "POST",
      body: JSON.stringify({ clinic_id: clinicId, rows, import_id: importId }),
    });
  }

  async getInventoryInsights(
    clinicId: number,
    range?: AnalyticsRange,
  ) {
    const params = new URLSearchParams({ clinic_id: String(clinicId) });
    if (range) {
      params.set("start_date", range.startDate);
      params.set("end_date", range.endDate);
      params.set("bucket", range.bucket);
    } else {
      params.set("days", "90");
    }
    return this.request<InventoryAnalyticsResponse>("/inventory/insights?" + params.toString());
  }

  async downloadInventoryCsv(
    clinicId: number,
    filters?: { category?: string; search?: string },
  ): Promise<ApiResponse<string>> {
    const params = new URLSearchParams({ clinic_id: String(clinicId) });
    if (filters?.category) params.set("category", filters.category);
    if (filters?.search) params.set("search", filters.search);
    const endpoint = "/inventory/export?" + params.toString();
    try {
      const headers: Record<string, string> = {};
      if (this.token) headers.Authorization = "Bearer " + this.token;
      const response = await fetch(this.baseUrl + endpoint, {
        headers,
        cache: "no-store",
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        return { error: error?.detail || "HTTP " + response.status };
      }
      return { data: await response.text() };
    } catch (error) {
      return { error: error instanceof Error ? error.message : "Network error" };
    }
  }

  // Order unified data
  async getOrderData(orderId: number) {
    return this.request(`/orders/${orderId}/data`);
  }

  async saveOrderData(orderId: number, data: Record<string, any>) {
    return this.request(`/orders/${orderId}/data`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async getOrderComponentData(orderId: number, componentType: string) {
    return this.request(`/orders/${orderId}/data/component/${componentType}`);
  }

  async saveOrderComponentData(orderId: number, componentType: string, data: Record<string, any>) {
    return this.request(`/orders/${orderId}/data/component/${componentType}`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  // Order Eyes
  

  // Billing
  async getBilling(id: number) {
    return this.request<Billing>(`/billing/${id}`);
  }

  async getBillingByOrder(orderId: number) {
    return this.request<Billing>(`/billing/order/${orderId}`);
  }

  async getBillingByContactLens(contactLensId: number) {
    return this.request<Billing>(`/billing/contact-lens/${contactLensId}`);
  }

  async getBillingsByClient(clientId: number) {
    return this.request<Billing[]>(`/billing/client/${clientId}`);
  }

  async createBilling(billing: any) {
    return this.request<Billing>('/billing/', {
      method: 'POST',
      body: JSON.stringify(billing),
    });
  }

  async updateBilling(id: number, billing: any) {
    return this.request<Billing>(`/billing/${id}`, {
      method: 'PUT',
      body: JSON.stringify(billing),
    });
  }

  async getBillingPayments(billingId: number) {
    return this.request<BillingPayment[]>(`/billing/${billingId}/payments`);
  }

  async createBillingPayment(billingId: number, payment: any, requestKey?: string) {
    return this.request<BillingPayment>(`/billing/${billingId}/payments`, {
      method: 'POST',
      headers: requestKey ? { 'Idempotency-Key': requestKey } : undefined,
      body: JSON.stringify(payment),
    });
  }

  async deleteBillingPayment(billingId: number, paymentId: number) {
    return this.request(`/billing/${billingId}/payments/${paymentId}`, {
      method: 'DELETE',
    });
  }

  // Order Line Items
  async getOrderLineItems(billingId: number) {
    return this.request<OrderLineItem[]>(`/order-line-items/billing/${billingId}`);
  }

  async createOrderLineItem(orderLineItem: any) {
    return this.request<OrderLineItem>('/order-line-items/', {
      method: 'POST',
      body: JSON.stringify(orderLineItem),
    });
  }

  async updateOrderLineItem(id: number, orderLineItem: any) {
    return this.request<OrderLineItem>(`/order-line-items/${id}`, {
      method: 'PUT',
      body: JSON.stringify(orderLineItem),
    });
  }

  async deleteOrderLineItem(id: number) {
    return this.request(`/order-line-items/${id}`, {
      method: 'DELETE',
    });
  }

  // Referrals
  async getReferrals(clinicId?: number) {
    const url = clinicId ? `/referrals/?clinic_id=${clinicId}` : '/referrals/';
    return this.request<Referral[]>(url);
  }

  async getReferral(id: number) {
    return this.request<Referral>(`/referrals/${id}`);
  }

  async getReferralsByClient(clientId: number) {
    return this.request<Referral[]>(`/referrals/client/${clientId}`);
  }

  async createReferral(referral: any, requestKey?: string) {
    return this.request<Referral>('/referrals/', {
      method: 'POST',
      headers: requestKeyHeader(requestKey),
      body: JSON.stringify(referral),
    });
  }

  async updateReferral(id: number, referral: any) {
    return this.request<Referral>(`/referrals/${id}`, {
      method: 'PUT',
      body: JSON.stringify(referral),
    });
  }

  async deleteReferral(id: number) {
    return this.request(`/referrals/${id}`, {
      method: 'DELETE',
    });
  }

  // Referral unified data
  async getReferralData(referralId: number) {
    return this.request(`/referrals/${referralId}/data`);
  }

  async saveReferralData(referralId: number, data: Record<string, any>) {
    return this.request(`/referrals/${referralId}/data`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async getReferralComponentData(referralId: number, componentType: string) {
    return this.request(`/referrals/${referralId}/data/component/${componentType}`);
  }

  async saveReferralComponentData(referralId: number, componentType: string, data: Record<string, any>) {
    return this.request(`/referrals/${referralId}/data/component/${componentType}`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  // Referral Eyes
  async getReferralEyes(referralId: number) {
    return this.request<ReferralEye[]>(`/referral-eyes/referral/${referralId}`);
  }

  async createReferralEye(referralEye: any) {
    return this.request<ReferralEye>('/referral-eyes', {
      method: 'POST',
      body: JSON.stringify(referralEye),
    });
  }

  async updateReferralEye(id: number, referralEye: any) {
    return this.request<ReferralEye>(`/referral-eyes/${id}`, {
      method: 'PUT',
      body: JSON.stringify(referralEye),
    });
  }

  // Work Shifts
  async getWorkShift(id: number) {
    return this.request<WorkShift>(`/work-shifts/${id}`);
  }

  async getWorkShifts(userId: number) {
    return this.request<WorkShift[]>(`/work-shifts/user/${userId}`);
  }

  async getWorkShiftsByUserAndMonth(userId: number, year: number, month: number) {
    return this.request<WorkShift[]>(`/work-shifts/user/${userId}/month/${year}/${month}`);
  }

  async getWorkShiftsByUserAndDate(userId: number, date: string) {
    return this.request<WorkShift[]>(`/work-shifts/user/${userId}/date/${date}`);
  }

  async getActiveWorkShift(userId: number) {
    return this.request<WorkShift>(`/work-shifts/user/${userId}/active`);
  }

  async createWorkShift(workShift: any) {
    return this.request<WorkShift>('/work-shifts/', {
      method: 'POST',
      body: JSON.stringify(workShift),
    });
  }

  async updateWorkShift(id: number, workShift: any) {
    return this.request<WorkShift>(`/work-shifts/${id}`, {
      method: 'PUT',
      body: JSON.stringify(workShift),
    });
  }

  async deleteWorkShift(id: number) {
    return this.request(`/work-shifts/${id}`, {
      method: 'DELETE',
    });
  }

  async getWorkShiftStats(userId: number, year: number, month: number) {
    return this.request(`/work-shifts/user/${userId}/stats/${year}/${month}`);
  }

  async getWorkShiftsByUserAndRange(userId: number, startDate: string, endDate: string) {
    const params = new URLSearchParams({ start_date: startDate, end_date: endDate });
    return this.request<WorkShift[]>(`/work-shifts/user/${userId}/range?${params}`);
  }

  /** Employees' ID numbers, by user id, for those the caller may see. */
  async getNationalIds(userIds: number[]) {
    const params = new URLSearchParams({ user_ids: userIds.join(',') });
    return this.request<Record<string, string | null>>(`/users/national-ids?${params}`);
  }

  async updateNationalId(userId: number, nationalId: string | null) {
    return this.request<{ user_id: number; national_id: string | null }>(`/users/${userId}/national-id`, {
      method: 'PUT',
      body: JSON.stringify({ national_id: nationalId }),
    });
  }

  async getTeamWorkSummary(userIds: number[], startDate: string, endDate: string) {
    const params = new URLSearchParams({ user_ids: userIds.join(','), start_date: startDate, end_date: endDate });
    return this.request<Array<{ user_id: number; total_minutes: number; shifts: number; active_days: number; open_shifts: number }>>(`/work-shifts/team-summary?${params}`);
  }

  async getWorkforceAnalytics(userId: number, range: AnalyticsRange) {
    const params = new URLSearchParams({
      start_date: range.startDate,
      end_date: range.endDate,
      bucket: range.bucket,
    });
    return this.request<WorkforceAnalyticsResponse>(
      `/work-shifts/analytics/${userId}?${params.toString()}`,
    );
  }

  // Campaigns
  async getCampaigns(clinicId?: number) {
    const url = clinicId ? `/campaigns/?clinic_id=${clinicId}` : '/campaigns/';
    return this.request<Campaign[]>(url);
  }

  async getCampaign(id: number) {
    return this.request<Campaign>(`/campaigns/${id}`);
  }

  async createCampaign(campaign: any) {
    return this.request<Campaign>('/campaigns/', {
      method: 'POST',
      body: JSON.stringify(campaign),
    });
  }

  async updateCampaign(id: number, campaign: any) {
    return this.request<Campaign>(`/campaigns/${id}`, {
      method: 'PUT',
      body: JSON.stringify(campaign),
    });
  }

  async deleteCampaign(id: number) {
    return this.request(`/campaigns/${id}`, {
      method: 'DELETE',
    });
  }

  async getCampaignClientExecution(campaignId: number, clientId: number) {
    return this.request(`/campaigns/${campaignId}/client-execution/${clientId}`);
  }

  async addCampaignClientExecution(campaignId: number, clientId: number) {
    return this.request(`/campaigns/${campaignId}/client-execution/${clientId}`, {
      method: 'POST',
    });
  }

  async deleteCampaignClientExecutions(campaignId: number) {
    return this.request(`/campaigns/${campaignId}/client-executions`, {
      method: 'DELETE',
    });
  }

  // Chats
  async getChats(clinicId?: number, limit: number = 10, offset: number = 0, search?: string) {
    let url = `/chats/?limit=${limit}&offset=${offset}`;
    if (clinicId) {
      url += `&clinic_id=${clinicId}`;
    }
    if (search && search.trim()) {
      url += `&search=${encodeURIComponent(search.trim())}`;
    }
    return this.request<Chat[]>(url);
  }

  async getChat(id: number) {
    return this.request<Chat>(`/chats/${id}`);
  }

  async createChat(title: string, clinicId?: number) {
    return this.request<Chat>('/chats/', {
      method: 'POST',
      body: JSON.stringify({ title, clinic_id: clinicId }),
    });
  }

  async updateChat(id: number, chat: any) {
    return this.request<Chat>(`/chats/${id}`, {
      method: 'PUT',
      body: JSON.stringify(chat),
    });
  }

  async deleteChat(id: number) {
    return this.request(`/chats/${id}`, {
      method: 'DELETE',
    });
  }

  // Chat Messages
  async getChatMessages(chatId: number) {
    return this.request<ChatMessage[]>(`/chats/${chatId}/messages`);
  }

  async createChatMessage(messageData: { chat_id: number; type: string; content: string; data?: string }) {
    const { chat_id, ...payload } = messageData;
    return this.request<ChatMessage>(`/chats/${chat_id}/messages`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async updateChatMessage(chatId: number, id: number, chatMessage: any) {
    return this.request<ChatMessage>(`/chats/${chatId}/messages/${id}`, {
      method: 'PUT',
      body: JSON.stringify(chatMessage),
    });
  }

  async deleteChatMessage(chatId: number, id: number) {
    return this.request(`/chats/${chatId}/messages/${id}`, {
      method: 'DELETE',
    });
  }

  // Email Logs
  async getEmailLogs() {
    return this.request<EmailLog[]>('/email-logs/');
  }

  async getEmailLogsByAppointment(appointmentId: number) {
    return this.request<EmailLog[]>(`/email-logs/appointment/${appointmentId}`);
  }

  // Settings
  async getSettings(clinicId: number) {
    const url = `/settings/clinic/${clinicId}`;
    return this.request<Settings>(url);
  }

  async getSettingsByClinic(clinicId: number) {
    return this.request<Settings>(`/settings/clinic/${clinicId}`);
  }

  async getAllSettingsByCompany(companyId: number) {
    return this.request<Settings[]>(`/settings/company/${companyId}`);
  }

  async updateSettings(settings: any) {
    if (settings?.id) {
      return this.request<Settings>(`/settings/${settings.id}`, {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
    }
    return this.request<Settings>('/settings/', {
      method: 'POST',
      body: JSON.stringify(settings),
    });
  }

  async createSettings(settings: any) {
    return this.request<Settings>('/settings/', {
      method: 'POST',
      body: JSON.stringify(settings),
    });
  }

  async saveAll(payload: any) {
    return this.request('/settings/save-all', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  // Additional convenience methods
  async getClientById(id: number) {
    return this.getClient(id);
  }

  async getAppointmentById(id: number) {
    return this.getAppointment(id);
  }

  async getAllCampaigns() {
    return this.getCampaigns();
  }

  async getCampaignById(id: number) {
    return this.getCampaign(id);
  }

  async getAllClients() {
    return this.getClients();
  }

  async getCompanyNewClientsStats(companyId: number) {
    return this.request(`/clients/stats/company/${companyId}`);
  }

  async getAllAppointments() {
    return this.getAppointments();
  }

  async getAllExams() {
    return this.getExams();
  }

  async getAllOrders() {
    return this.getOrders();
  }

  // Lookup Tables - Generic methods for all lookup tables
  async getLookupTable(tableName: string, clinicId: number) {
    return this.request(`/lookups/${tableName}?clinic_id=${clinicId}`);
  }

  async createLookupItem(tableName: string, item: any) {
    return this.request(`/lookups/${tableName}`, {
      method: 'POST',
      body: JSON.stringify(item),
    });
  }

  async updateLookupItem(tableName: string, id: number, clinicId: number, item: any) {
    return this.request(`/lookups/${tableName}/${id}?clinic_id=${clinicId}`, {
      method: 'PUT',
      body: JSON.stringify(item),
    });
  }

  async deleteLookupItem(tableName: string, id: number, clinicId: number) {
    return this.request(`/lookups/${tableName}/${id}?clinic_id=${clinicId}`, {
      method: 'DELETE',
    });
  }

  // Specific lookup methods for backward compatibility
  async getLookupSuppliers(clinicId: number) {
    return this.request<LookupSupplier[]>(`/lookups/suppliers?clinic_id=${clinicId}`);
  }

  async createLookupSupplier(supplier: any) {
    return this.request<LookupSupplier>('/lookups/suppliers', {
      method: 'POST',
      body: JSON.stringify(supplier),
    });
  }

  async updateLookupSupplier(id: number, clinicId: number, supplier: any) {
    return this.request<LookupSupplier>(`/lookups/suppliers/${id}?clinic_id=${clinicId}`, {
      method: 'PUT',
      body: JSON.stringify(supplier),
    });
  }

  async deleteLookupSupplier(id: number, clinicId: number) {
    return this.request(`/lookups/suppliers/${id}?clinic_id=${clinicId}`, {
      method: 'DELETE',
    });
  }

  // Generic Exam Data Methods
  private async _createExamData<T>(examType: string, data: Omit<T, 'id'>, layoutInstanceId: number): Promise<ApiResponse<T>> {
    return this.request<T>(`/exam-data/${examType}`, {
      method: 'POST',
      body: JSON.stringify({ data, layout_instance_id: layoutInstanceId }),
    });
  }
  
  private async _getExamData<T>(examType: string, layoutInstanceId: number): Promise<ApiResponse<T>> {
    return this.request<T>(`/exam-data/${examType}/${layoutInstanceId}`);
  }
  
  private async _updateExamData<T>(examType: string, id: number, data: Partial<T>): Promise<ApiResponse<T>> {
    return this.request<T>(`/exam-data/${examType}/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ data }),
    });
  }


  // Legacy methods for backward compatibility
  async createExamData(examType: string, data: any) {
    return this.request(`/exam-data/${examType}`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async getExamData(examType: string, layoutInstanceId: number) {
    return this.request(`/exam-data/${examType}/${layoutInstanceId}`);
  }

  async updateExamData(examType: string, id: number, data: any) {
    return this.request(`/exam-data/${examType}/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  }

  async deleteExamData(examType: string, id: number) {
    return this.request(`/exam-data/${examType}/${id}`, {
      method: 'DELETE',
    });
  }

  // Unified Exam Data API - replaces all individual exam component methods
  async getUnifiedExamData(layoutInstanceId: number) {
    return this.request(`/unified-exam-data/${layoutInstanceId}`);
  }

  async getExamWithLayouts(examId: number) {
    return this.request(`/exams/${examId}/with-layouts`);
  }

  async getExamPageData(examId: number) {
    return this.request(`/exams/${examId}/page-data`);
  }

  async saveUnifiedExamData(layoutInstanceId: number, data: Record<string, any>) {
    return this.request(`/unified-exam-data/${layoutInstanceId}`, {
      method: 'POST',
      headers: EXAM_WRITE_HEADERS,
      body: JSON.stringify(data),
    });
  }

  async deleteUnifiedExamData(layoutInstanceId: number) {
    return this.request(`/unified-exam-data/${layoutInstanceId}`, {
      method: 'DELETE',
      headers: EXAM_WRITE_HEADERS,
    });
  }

  async getUnifiedExamComponentData(layoutInstanceId: number, componentType: string) {
    return this.request(`/unified-exam-data/${layoutInstanceId}/component/${componentType}`);
  }

  async saveUnifiedExamComponentData(layoutInstanceId: number, componentType: string, data: Record<string, any>) {
    return this.request(`/unified-exam-data/${layoutInstanceId}/component/${componentType}`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  // Legacy methods for backward compatibility


  // OpenAI Chat
  async chatCompletions(request: any) {
    return this.request('/chat/completions', {
      method: 'POST',
      body: JSON.stringify(request),
    });
  }

  // Health check
  async healthCheck() {
    return this.request('/health');
  }

  // Dashboard aggregated endpoint
  async getDashboardHome(clinicId: number, startDate?: string, endDate?: string) {
    const params = new URLSearchParams();
    params.append('clinic_id', String(clinicId));
    if (startDate) params.append('start_date', startDate);
    if (endDate) params.append('end_date', endDate);
    const qs = params.toString();
    return this.request(`/dashboard/home?${qs}`);
  }

  async getDashboardCalendarRevision(clinicId: number) {
    return this.request<{ calendar_revision: number }>(`/dashboard/calendar-revision?clinic_id=${clinicId}`);
  }

  // Unified search
  async unifiedSearch(query: string, clinicId?: number, options?: { limit?: number; offset?: number; signal?: AbortSignal }) {
    const params = new URLSearchParams();
    params.append('q', query);
    if (clinicId) params.append('clinic_id', String(clinicId));
    if (options?.limit !== undefined) params.append('limit', String(options.limit));
    if (options?.offset !== undefined) params.append('offset', String(options.offset));
    const qs = params.toString();
    return this.request<{ items: Array<{ type: string; id: number; title: string; subtitle?: string; description?: string; client_id?: number; client_details?: SearchClientDetails }>; total: number }>(`/search?${qs}`, { signal: options?.signal });
  }

  async searchPrescription(criteria: PrescriptionSearchCriteria) {
    return this.request<{ items: PrescriptionSearchResult[]; total: number }>('/search/prescription', {
      method: 'POST',
      body: JSON.stringify(criteria),
    });
  }

  // Control Center aggregated endpoints
  async getControlCenterDashboard(companyId: number) {
    return this.request(`/control-center/dashboard/${companyId}`);
  }

  async getControlCenterAnalytics(
    companyId: number,
    range: AnalyticsRange,
    clinicId?: number,
  ) {
    const params = new URLSearchParams({
      start_date: range.startDate,
      end_date: range.endDate,
      bucket: range.bucket,
    });
    if (clinicId) params.set("clinic_id", String(clinicId));
    return this.request<CompanyAnalyticsResponse>(
      `/control-center/analytics/${companyId}?${params.toString()}`,
    );
  }

  async getControlCenterUsers(companyId: number) {
    return this.request(`/control-center/users/${companyId}`);
  }

  async getControlCenterClinics(companyId: number) {
    return this.request(`/control-center/clinics/${companyId}`);
  }

  async ccStatsUsersClientsPerClinic(companyId: number) {
    return this.request(`/control-center/stats/users-clients-per-clinic/${companyId}`);
  }

  async ccStatsOverview(companyId: number, range: '7d' | '30d' | '12m' = '30d') {
    return this.request(`/control-center/stats/overview/${companyId}?range=${range}`);
  }

  async ccStatsAppointmentsMonthPerClinic(companyId: number) {
    return this.request(`/control-center/stats/appointments-month-per-clinic/${companyId}`);
  }

  async ccStatsNewClientsSeries(companyId: number, months: number = 12) {
    return this.request(`/control-center/stats/new-clients-series/${companyId}?months=${months}`);
  }

  async ccStatsAov(companyId: number, months: number = 3) {
    return this.request(`/control-center/stats/aov/${companyId}?months=${months}`);
  }

  async ccStatsOrdersByType(companyId: number, months: number = 6) {
    return this.request(`/control-center/stats/orders-by-type/${companyId}?months=${months}`);
  }

  async ccStatsTopSkus(companyId: number, months: number = 6, limit: number = 10) {
    return this.request(`/control-center/stats/top-skus/${companyId}?months=${months}&limit=${limit}`);
  }

  async campaignRequest<T = unknown>(path: string, body?: unknown, method?: string) {
    const response = await this.request<T>(path, body === undefined && !method ? undefined : {
      method: method || 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (response.error) throw new Error(String(response.error));
    return response.data as T;
  }

  // Campaign operations
  async campaignSchedulerStatus() {
    return this.request('/campaigns/scheduler/status');
  }

  async campaignSchedulerRestart() {
    return this.request('/campaigns/scheduler/restart', {
      method: 'POST',
    });
  }

  async campaignExecuteTest(campaignId: number) {
    return this.request(`/campaigns/${campaignId}/execute-test`, {
      method: 'POST',
    });
  }

  async campaignExecuteFull(campaignId: number) {
    return this.request(`/campaigns/${campaignId}/execute-full`, {
      method: 'POST',
    });
  }

  async campaignGetTargetClients(campaignId: number) {
    return this.request(`/campaigns/${campaignId}/target-clients`);
  }

  async campaignValidate(campaignId: number) {
    return this.request(`/campaigns/${campaignId}/validate`);
  }

  async googleCalendarRequest<T>(action: string, body?: unknown, method = 'POST'): Promise<T> {
    const response = await this.request<T>(`/google/calendar/${action}`, body === undefined ? undefined : {
      method, body: JSON.stringify(body),
    });
    if (response.error) throw new Error(response.error);
    return response.data as T;
  }

  // Google operations
  async googleOAuthAuthenticate() {
    return this.request('/google/oauth/authenticate', {
      method: 'POST',
    });
  }

  async googleOAuthRefreshToken(refreshToken: string) {
    return this.request('/google/oauth/refresh-token', {
      method: 'POST',
      body: JSON.stringify({ refreshToken }),
    });
  }

  async googleOAuthValidateTokens(tokens: any) {
    return this.request('/google/oauth/validate-tokens', {
      method: 'POST',
      body: JSON.stringify(tokens),
    });
  }



  // AI operations
  async aiChat(message: string, conversationHistory: any[], chatId?: number) {
    return this.request('/ai/chat', {
      method: 'POST',
      body: JSON.stringify({ message, conversationHistory, locale: getActiveLocale(), chat_id: chatId }),
    });
  }

  async aiChatStream(
    message: string,
    conversationHistory: any[],
    chatId: number | null,
    onChunk: (chunk: string, fullMessage: string, currentPart?: string | any[]) => void,
    onDone: (fullMessage: string, parts?: any[]) => void,
    onTool?: (evt: { phase: 'start'|'end'|'error'; name?: string; args?: any; output?: any; parts?: any[] }) => void,
    signal?: AbortSignal
  ) {
    const url = `${this.baseUrl}/ai/chat/stream`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (this.token) headers['Authorization'] = `Bearer ${this.token}`;
    const res = await fetch(url, {
      method: 'POST',
      headers,
      signal,
      body: JSON.stringify({ message, conversationHistory, locale: getActiveLocale(), chat_id: chatId ?? undefined }),
    });
    if (!res.ok) throw new Error(i18n.t('ai.failed'));
    const reader = res.body?.getReader();
    if (!reader) throw new Error(i18n.t('ai.failed'));
    const decoder = new TextDecoder();
    let buffer = '';
    let doneReceived = false;
    let lastFullMessage = '';
    let lastParts: any[] | undefined = [];
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let sepIndex;
      while ((sepIndex = buffer.indexOf('\n\n')) !== -1) {
        const frame = buffer.slice(0, sepIndex);
        buffer = buffer.slice(sepIndex + 2);
        const line = frame.trim();
        if (!line) continue;
        if (line.startsWith('data:')) {
          const dataStr = line.slice(5).trim();
          let payload;
          try { payload = JSON.parse(dataStr); } catch { continue; }
          {
            if (payload.error) {
              await reader.cancel();
              throw new Error(payload.errorCode ? i18n.t(payload.errorCode) : i18n.t('ai.failed'));
            }
            if (payload.tool && onTool) {
              const { phase, name, args, output } = payload.tool;
              onTool({ phase, name, args, output, parts: payload.parts });
              if (Array.isArray(payload.parts)) lastParts = payload.parts;
              continue;
            }
            if (payload.done) {
              doneReceived = true;
              lastFullMessage = payload.message || lastFullMessage || '';
              lastParts = Array.isArray(payload.parts) ? payload.parts : lastParts;
              onDone(lastFullMessage, lastParts);
            } else if (payload.currentTextPart !== undefined) {
              lastFullMessage = payload.fullMessage || lastFullMessage;
              onChunk(payload.chunk || '', lastFullMessage, payload.currentTextPart);
            } else {
              lastFullMessage = payload.fullMessage || lastFullMessage;
              lastParts = Array.isArray(payload.parts) ? payload.parts : lastParts;
              onChunk(payload.chunk || '', lastFullMessage, lastParts);
            }
          }
        }
      }
    }
    if (!doneReceived) {
      throw new Error(i18n.t('ai.failed'));
    }
  }

  async aiExecuteAction(action: string, data: any) {
    return this.request('/ai/execute-action', {
      method: 'POST',
      body: JSON.stringify({ action, data }),
    });
  }

  async aiGenerateMainState(clientId: number) {
    return this.request(`/ai/generate-main-state/${clientId}`, {
      method: 'POST',
    });
  }

  async aiGeneratePartState(clientId: number, part: string) {
    return this.request(`/ai/generate-part-state/${clientId}/${part}?locale=${getActiveLocale()}`, {
      method: 'POST',
    });
  }

  async aiGenerateAllStates(clientId: number) {
    return this.request<{ success: boolean; states: Record<string, string>; locale: string }>(`/ai/generate-all-states/${clientId}?locale=${getActiveLocale()}`, {
      method: 'POST',
    });
  }

  async aiCreateCampaignFromPrompt(prompt: string, clinicId?: number) {
    return this.request('/ai/create-campaign-from-prompt', {
      method: 'POST',
      body: JSON.stringify({ prompt, clinic_id: clinicId, locale: getActiveLocale() }),
    });
  }

  async deleteCoverTestExam(id: number) {
    const response = await this.request(`/exam-data/cover-test/${id}`, {
      method: 'DELETE',
    });
    return response;
  }

  async deleteCornealTopographyExam(id: number) {
    const response = await this.request(`/exam-data/corneal-topography/${id}`, {
      method: 'DELETE',
    });
    return response;
  }

  // Batch API methods for loading and saving all exam data at once
  async getAllExamData(layoutInstanceId: number) {
    return this.request(`/exam-data/batch/${layoutInstanceId}`);
  }

  async saveAllExamData(layoutInstanceId: number, examData: Record<string, any>) {
    return this.request(`/exam-data/batch/${layoutInstanceId}`, {
      method: 'POST',
      body: JSON.stringify({
        layout_instance_id: layoutInstanceId,
        exam_data: examData
      }),
    });
  }

  // WhatsApp
  async connectWhatsApp(companyId: number, accessToken: string) {
    return this.request('/whatsapp/connect', {
      method: 'POST',
      body: JSON.stringify({ company_id: companyId, access_token: accessToken }),
    });
  }

  async createSoftOpticImport(data: {
    clinicId: number;
    sourceMetadata: Record<string, any>;
    exportSummary: Record<string, any>;
    includeDocuments: boolean;
    clientImportLimit?: number | null;
  }) {
    return this.request('/migration/softoptic/imports', {
      method: 'POST',
      body: JSON.stringify({
        clinic_id: data.clinicId,
        source_metadata: data.sourceMetadata || {},
        export_summary: data.exportSummary || {},
        include_documents: data.includeDocuments,
        client_import_limit: data.clientImportLimit ?? null,
      }),
    });
  }

  async uploadSoftOpticBundle(jobId: string, zipPath: string) {
    if (!window.electronAPI?.softOpticUploadBundle) {
      return { error: 'SoftOptic bundle upload is available only in the Electron app' };
    }
    if (this.token && this.isTokenExpiringSoon(this.token)) {
      await this.refreshTokenIfPossible();
    }
    return window.electronAPI.softOpticUploadBundle({
      apiBaseUrl: this.baseUrl,
      jobId,
      zipPath,
      accessToken: this.token || '',
    });
  }

  async getSoftOpticUploadStatus(jobId: string) {
    if (!window.electronAPI?.softOpticUploadStatus) {
      return null;
    }
    return window.electronAPI.softOpticUploadStatus({ jobId });
  }

  async getSoftOpticImport(jobId: string) {
    return this.request(`/migration/softoptic/imports/${jobId}`);
  }

  async listSoftOpticImports(clinicId: number, activeOnly = false) {
    const params = new URLSearchParams({ clinic_id: String(clinicId), limit: '5' });
    if (activeOnly) params.set('active_only', 'true');
    return this.request(`/migration/softoptic/imports?${params.toString()}`);
  }

  async pauseSoftOpticImport(jobId: string) {
    return this.request(`/migration/softoptic/imports/${jobId}/pause`, { method: 'POST' });
  }

  async resumeSoftOpticImport(jobId: string) {
    return this.request(`/migration/softoptic/imports/${jobId}/resume`, { method: 'POST' });
  }

  async cancelSoftOpticImport(jobId: string) {
    return this.request(`/migration/softoptic/imports/${jobId}/cancel`, { method: 'POST' });
  }

  async getMigrationCapabilities() {
    return this.request('/migration/capabilities');
  }

  async createMigrationImport(data: {
    clinicId: number;
    sourceSystem: 'softoptic' | 'optitech' | 'opticplus';
    sourceMetadata: Record<string, any>;
    exportSummary: Record<string, any>;
    includeDocuments: boolean;
    importUsers?: boolean;
    clientImportLimit?: number | null;
    clientAccountCode?: string | null;
    bundleFormatVersion?: number | null;
    sourceFingerprint?: string | null;
    previousImportJobId?: string | null;
  }) {
    return this.request('/migration/imports', {
      method: 'POST',
      body: JSON.stringify({
        clinic_id: data.clinicId,
        source_system: data.sourceSystem,
        source_metadata: data.sourceMetadata || {},
        export_summary: data.exportSummary || {},
        bundle_format_version: data.bundleFormatVersion ?? null,
        source_fingerprint: data.sourceFingerprint ?? null,
        ...(data.previousImportJobId ? { previous_import_job_id: data.previousImportJobId } : {}),
        options: {
          include_documents: data.includeDocuments,
          import_users: data.importUsers ?? false,
          client_import_limit: data.clientImportLimit ?? null,
          client_account_code: data.clientAccountCode ?? null,
        },
      }),
    });
  }

  async listMigrationImports(
    clinicId: number,
    sourceSystem?: 'softoptic' | 'optitech' | 'opticplus',
    activeOnly = false,
  ) {
    const params = new URLSearchParams({ clinic_id: String(clinicId), limit: '10' });
    if (sourceSystem) params.set('source_system', sourceSystem);
    if (activeOnly) params.set('active_only', 'true');
    return this.request(`/migration/imports?${params.toString()}`);
  }

  async getMigrationImport(jobId: string) {
    return this.request(`/migration/imports/${jobId}`);
  }

  async getMigrationReportDownload(jobId: string) {
    return this.request<{ url: string; file_name: string }>(
      `/migration/imports/${jobId}/report-download`,
    );
  }

  async getMigrationSourceArchiveDownload(jobId: string) {
    return this.request<{ url: string; file_name: string; sha256: string }>(
      `/migration/imports/${jobId}/source-archive-download`,
    );
  }

  async getMigrationReferenceData(jobId: string, table: string, q: string, page: number) {
    const params = new URLSearchParams({ table, q, page: String(page), limit: '25' });
    return this.request<{ items: Array<{ source_key: string; values: Record<string, unknown> }>; total: number; page: number; limit: number }>(
      `/migration/imports/${jobId}/reference-data?${params}`,
    );
  }

  async getImportedProfileHistory(clientId: number) {
    return this.request<{available: boolean; source_system: string; values: Record<string, unknown>}>(`/migration-source-data/client/${clientId}/profile-history`);
  }

  async getMigrationSourceDataSummary(
    recordType: 'client' | 'exam' | 'order' | 'contact_lens_order' | 'medical_log',
    recordId: number,
  ) {
    return this.request<{
      available: boolean;
      source_systems: string[];
      row_count: number;
      latest_raw_captured_at: string | null;
    }>(`/migration-source-data/${recordType}/${recordId}/summary`);
  }

  async getMigrationSourceData(
    recordType: 'client' | 'exam' | 'order' | 'contact_lens_order' | 'medical_log',
    recordId: number,
  ) {
    return this.request<{
      rows: Array<{
        source_system: string;
        source_table: string;
        raw_row_ref: string;
        migration_job_id: string | null;
        raw_payload: Record<string, unknown>;
        raw_payload_sha256: string | null;
        raw_captured_at: string | null;
      }>;
    }>(`/migration-source-data/${recordType}/${recordId}`);
  }

  async uploadMigrationBundle(jobId: string, zipPath: string) {
    const uploader = window.electronAPI?.migrationUploadBundle || window.electronAPI?.softOpticUploadBundle;
    if (!uploader) return { error: 'Migration upload is available only in the Electron app' };
    if (this.token && this.isTokenExpiringSoon(this.token)) await this.refreshTokenIfPossible();
    return uploader({ apiBaseUrl: this.baseUrl, jobId, zipPath, accessToken: this.token || '' });
  }

  async getMigrationUploadStatus(jobId: string) {
    const reader = window.electronAPI?.migrationUploadStatus || window.electronAPI?.softOpticUploadStatus;
    return reader ? reader({ jobId }) : null;
  }

  async pauseMigrationImport(jobId: string) {
    return this.request(`/migration/imports/${jobId}/pause`, { method: 'POST' });
  }

  async resumeMigrationImport(jobId: string) {
    return this.request(`/migration/imports/${jobId}/resume`, { method: 'POST' });
  }

  async cancelMigrationImport(jobId: string) {
    return this.request(`/migration/imports/${jobId}/cancel`, { method: 'POST' });
  }

  async getMigrationRollbackPreview(jobId: string) {
    return this.request(`/migration/imports/${jobId}/rollback-preview`);
  }

  async previewClinicDataPrune(clinicId: number, section?: string) {
    const query = section ? `?section=${encodeURIComponent(section)}` : '';
    return this.request(`/clinics/${clinicId}/data-prune/preview${query}`, { method: 'POST' });
  }

  async getActiveClinicDataPrune(clinicId: number) {
    return this.request(`/clinics/${clinicId}/data-prune/active`);
  }

  async startClinicDataPrune(clinicId: number, clinicName: string, confirmationToken: string) {
    return this.request(`/clinics/${clinicId}/data-prune`, {
      method: 'POST',
      body: JSON.stringify({ clinic_name: clinicName, confirmation_token: confirmationToken }),
    });
  }

  async getClinicDataPrune(clinicId: number, jobId: string) {
    return this.request(`/clinics/${clinicId}/data-prune/${jobId}`);
  }

  async resumeClinicDataPrune(clinicId: number, jobId: string) {
    return this.request(`/clinics/${clinicId}/data-prune/${jobId}/resume`, { method: 'POST' });
  }
}

export const apiClient = new ApiClient(); 
