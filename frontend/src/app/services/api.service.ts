import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Observable, finalize, shareReplay, tap } from 'rxjs';
import {
  BreachStateDto,
  BrokerScanRunDto,
  CatalogBreachEntryDto,
  CatalogResponseDto,
  DataBrokerDto,
  EmailSettingsDto,
  FamilyMemberDto,
  ProfileUpdatePayload,
  RemovalRequestDto,
  ReplyClassificationDto,
  RequestMessagePreviewDto,
} from '../models/api.models';

export interface AuthSessionResponse {
  accessToken: string;
  token: string;
  expiresIn: number;
  user: FamilyMemberDto;
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  private token: string | null = null;
  private refreshInFlight$: Observable<AuthSessionResponse> | null = null;

  constructor() {
    try {
      this.token = sessionStorage.getItem('bs_token');
    } catch {
      this.token = null;
    }
  }

  getAccessToken(): string | null {
    return this.token;
  }

  setToken(token: string | null): void {
    this.token = token;
    try {
      if (token) {
        sessionStorage.setItem('bs_token', token);
      } else {
        sessionStorage.removeItem('bs_token');
      }
    } catch {
      // ignore storage errors
    }
  }

  private headers(): HttpHeaders {
    return this.token ? new HttpHeaders({ Authorization: `Bearer ${this.token}` }) : new HttpHeaders();
  }

  getAuthStatus(): Observable<{ hasAccounts: boolean; hasRefreshCookie?: boolean; user: FamilyMemberDto | null }> {
    return this.http.get<{ hasAccounts: boolean; hasRefreshCookie?: boolean; user: FamilyMemberDto | null }>(
      '/api/auth/status',
      {
        headers: this.headers(),
        withCredentials: true,
      },
    );
  }

  registerAdmin(payload: {
    fullName: string;
    privacyEmail: string;
    password: string;
    jurisdiction: string;
  }): Observable<AuthSessionResponse> {
    return this.http.post<AuthSessionResponse>('/api/auth/onboarding', payload, { withCredentials: true });
  }

  login(email: string, password: string): Observable<AuthSessionResponse> {
    return this.http.post<AuthSessionResponse>(
      '/api/auth/login',
      { email, password },
      { withCredentials: true },
    );
  }

  refreshAccessToken(): Observable<AuthSessionResponse> {
    if (!this.refreshInFlight$) {
      this.refreshInFlight$ = this.http
        .post<AuthSessionResponse>('/api/auth/refresh', {}, { withCredentials: true })
        .pipe(
          tap((res) => this.setToken(res.accessToken || res.token)),
          finalize(() => {
            this.refreshInFlight$ = null;
          }),
          shareReplay(1),
        );
    }
    return this.refreshInFlight$;
  }

  logout(): Observable<{ ok: boolean }> {
    return this.http.post<{ ok: boolean }>('/api/auth/logout', {}, { headers: this.headers(), withCredentials: true });
  }

  updateProfile(payload: ProfileUpdatePayload): Observable<{ user: FamilyMemberDto }> {
    return this.http.put<{ user: FamilyMemberDto }>('/api/account/profile', payload, {
      headers: this.headers(),
    });
  }

  getMembers(): Observable<FamilyMemberDto[]> {
    return this.http.get<FamilyMemberDto[]>('/api/members', { headers: this.headers() });
  }

  createMember(payload: {
    fullName: string;
    privacyEmail: string;
    password: string;
    role: 'admin' | 'member';
    jurisdiction: string;
  }): Observable<FamilyMemberDto> {
    return this.http.post<FamilyMemberDto>('/api/members', payload, { headers: this.headers() });
  }

  deleteMember(memberId: string): Observable<void> {
    return this.http.delete<void>(`/api/members/${encodeURIComponent(memberId)}`, {
      headers: this.headers(),
    });
  }

  getBrokers(): Observable<{ brokers: DataBrokerDto[]; brokerSync: { githubJsonUrl: string } }> {
    return this.http.get<{ brokers: DataBrokerDto[]; brokerSync: { githubJsonUrl: string } }>(
      '/api/brokers',
      { headers: this.headers() },
    );
  }

  createBroker(payload: {
    name: string;
    privacyEmail: string;
    optOutUrl: string;
    category: string;
    searchUrlTemplate?: string;
  }): Observable<DataBrokerDto> {
    return this.http.post<DataBrokerDto>('/api/brokers', payload, { headers: this.headers() });
  }

  deleteBroker(brokerId: string): Observable<void> {
    return this.http.delete<void>(`/api/brokers/${encodeURIComponent(brokerId)}`, {
      headers: this.headers(),
    });
  }

  syncBrokers(githubJsonUrl: string): Observable<{ addedCount: number; updatedCount: number }> {
    return this.http.post<{ addedCount: number; updatedCount: number }>(
      '/api/brokers/sync',
      { githubJsonUrl },
      { headers: this.headers() },
    );
  }

  getScans(memberId?: string): Observable<{ scans: BrokerScanRunDto[] }> {
    const query = memberId ? `?memberId=${encodeURIComponent(memberId)}` : '';
    return this.http.get<{ scans: BrokerScanRunDto[] }>(`/api/scans${query}`, { headers: this.headers() });
  }

  runLiveScan(memberId: string): Observable<{ scan: BrokerScanRunDto }> {
    return this.http.post<{ scan: BrokerScanRunDto }>(
      '/api/scans/run',
      { memberId },
      { headers: this.headers() },
    );
  }

  queueBrokers(memberId: string, brokerIds: string[]): Observable<{ addedCount: number }> {
    return this.http.post<{ addedCount: number }>(
      '/api/requests/queue',
      { memberId, brokerIds },
      { headers: this.headers() },
    );
  }

  getRequests(memberId?: string): Observable<RemovalRequestDto[]> {
    const query = memberId ? `?memberId=${encodeURIComponent(memberId)}` : '';
    return this.http.get<RemovalRequestDto[]>(`/api/requests${query}`, { headers: this.headers() });
  }

  getRequestPreview(requestId: string): Observable<RequestMessagePreviewDto> {
    return this.http.get<RequestMessagePreviewDto>(
      `/api/requests/${encodeURIComponent(requestId)}/preview`,
      { headers: this.headers() },
    );
  }

  sendQueued(): Observable<{ sentCount: number; failedCount: number; lastError: string | null }> {
    return this.http.post<{ sentCount: number; failedCount: number; lastError: string | null }>(
      '/api/requests/send-queued',
      {},
      { headers: this.headers() },
    );
  }

  sendRequest(requestId: string): Observable<{ status: string }> {
    return this.http.post<{ status: string }>(
      `/api/requests/${encodeURIComponent(requestId)}/send`,
      {},
      { headers: this.headers() },
    );
  }

  markRemoved(requestId: string): Observable<{ status: string }> {
    return this.http.post<{ status: string }>(
      `/api/requests/${encodeURIComponent(requestId)}/mark-removed`,
      {},
      { headers: this.headers() },
    );
  }

  sendRebuttal(requestId: string, subject: string, body: string): Observable<{ status: string }> {
    return this.http.post<{ status: string }>(
      `/api/requests/${encodeURIComponent(requestId)}/rebuttal`,
      { subject, body },
      { headers: this.headers() },
    );
  }

  chaseQuiet(memberId?: string): Observable<{ chasedCount: number }> {
    const query = memberId ? `?memberId=${encodeURIComponent(memberId)}` : '';
    return this.http.post<{ chasedCount: number }>(
      `/api/requests/chase${query}`,
      {},
      { headers: this.headers() },
    );
  }

  checkReplies(): Observable<{ checkedMessages: number; matchedCount: number }> {
    return this.http.post<{ checkedMessages: number; matchedCount: number }>(
      '/api/replies/check',
      {},
      { headers: this.headers() },
    );
  }

  classifyReply(
    requestId: string,
    replyText: string,
    applyUpdate: boolean,
  ): Observable<ReplyClassificationDto> {
    return this.http.post<ReplyClassificationDto>(
      '/api/replies/classify',
      { requestId, replyText, applyUpdate },
      { headers: this.headers() },
    );
  }

  getBreaches(): Observable<BreachStateDto> {
    return this.http.get<BreachStateDto>('/api/breaches', { headers: this.headers() });
  }

  checkBreaches(query: string, queryType = 'auto'): Observable<BreachStateDto> {
    return this.http.post<BreachStateDto>(
      '/api/breaches/check',
      { query, queryType },
      { headers: this.headers() },
    );
  }

  scanProfileBreaches(): Observable<BreachStateDto> {
    return this.http.post<BreachStateDto>('/api/breaches/scan-profile', {}, { headers: this.headers() });
  }

  getBreachCatalog(q = '', category = 'all', limit = 80): Observable<CatalogResponseDto> {
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (category && category !== 'all') params.set('category', category);
    params.set('limit', String(limit));
    return this.http.get<CatalogResponseDto>(`/api/breaches/catalog?${params.toString()}`, {
      headers: this.headers(),
    });
  }

  trackCatalogBreach(entry: CatalogBreachEntryDto): Observable<BreachStateDto> {
    return this.http.post<BreachStateDto>(
      '/api/breaches/track-catalog',
      {
        name: entry.name,
        title: entry.title,
        domain: entry.domain,
        breachDate: entry.breachDate,
        breachYear: entry.breachYear,
        pwnCount: entry.pwnCount,
        description: entry.description,
        dataClasses: entry.dataClasses,
      },
      { headers: this.headers() },
    );
  }

  toggleProtectionStep(stepId: string, completed: boolean): Observable<BreachStateDto> {
    return this.http.post<BreachStateDto>(
      '/api/breaches/protection-step',
      { stepId, completed },
      { headers: this.headers() },
    );
  }

  toggleBreachResolved(queryKey: string, breachName: string, resolved: boolean): Observable<BreachStateDto> {
    return this.http.post<BreachStateDto>(
      '/api/breaches/resolve',
      { queryKey, breachName, resolved },
      { headers: this.headers() },
    );
  }

  getPasswordRange(prefix: string): Observable<{ prefix: string; rangeText: string }> {
    return this.http.get<{ prefix: string; rangeText: string }>(
      `/api/breaches/password-range/${encodeURIComponent(prefix)}`,
      { headers: this.headers() },
    );
  }

  getEmailSettings(): Observable<EmailSettingsDto> {
    return this.http.get<EmailSettingsDto>('/api/email-settings', { headers: this.headers() });
  }

  saveEmailSettings(payload: Partial<EmailSettingsDto> & { smtpPassword?: string }): Observable<EmailSettingsDto> {
    return this.http.put<EmailSettingsDto>('/api/email-settings', payload, { headers: this.headers() });
  }

  testEmailSettings(
    payload: Partial<EmailSettingsDto> & { smtpPassword?: string },
  ): Observable<{ ok: boolean; verifiedAt: string; summary: string }> {
    return this.http.post<{ ok: boolean; verifiedAt: string; summary: string }>(
      '/api/email-settings/test',
      payload,
      { headers: this.headers() },
    );
  }
}
