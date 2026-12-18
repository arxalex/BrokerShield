import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

export interface FamilyMemberDto {
  id: string;
  fullName: string;
  relationship: string;
  privacyEmail: string;
  jurisdiction: string;
  city: string;
  region: string;
  aliases: string[];
}

export interface RemovalRequestDto {
  id: string;
  referenceId: string;
  memberId: string;
  brokerId: string;
  status: string;
  sentAt: string | null;
  deadlineAt: string | null;
  followUpCount: number;
  brokerTicketId: string | null;
}

export interface EmailSettingsDto {
  mode: 'provider' | 'host_server' | 'container_mailserver';
  providerKey: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: string;
  smtpUsername: string;
  hasPassword: boolean;
  imapHost: string;
  imapPort: number;
  imapSecurity: string;
  imapFolder: string;
  imapPollMinutes: number;
  imapUseBodyPeek: boolean;
  batchDelaySeconds: number;
  dailySendLimit: number;
  containerDomain: string;
  containerHostname: string;
  containerDkimSelector: string;
  containerEnableSpfDkim: boolean;
  containerEnableImap: boolean;
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);

  getMembers(): Observable<FamilyMemberDto[]> {
    return this.http.get<FamilyMemberDto[]>('/api/members');
  }

  createMember(payload: Omit<FamilyMemberDto, 'id'>): Observable<FamilyMemberDto> {
    return this.http.post<FamilyMemberDto>('/api/members', payload);
  }

  getRequests(memberId?: string): Observable<RemovalRequestDto[]> {
    const query = memberId ? `?memberId=${encodeURIComponent(memberId)}` : '';
    return this.http.get<RemovalRequestDto[]>(`/api/requests${query}`);
  }

  sendRequest(requestId: string): Observable<{ status: string }> {
    return this.http.post<{ status: string }>(`/api/requests/${requestId}/send`, {});
  }

  chaseQuiet(memberId?: string): Observable<{ chasedCount: number }> {
    const query = memberId ? `?memberId=${encodeURIComponent(memberId)}` : '';
    return this.http.post<{ chasedCount: number }>(`/api/requests/chase${query}`, {});
  }

  classifyReply(requestId: string, replyText: string, applyUpdate: boolean): Observable<any> {
    return this.http.post('/api/replies/classify', { requestId, replyText, applyUpdate });
  }

  getEmailSettings(): Observable<EmailSettingsDto> {
    return this.http.get<EmailSettingsDto>('/api/email-settings');
  }

  saveEmailSettings(payload: Partial<EmailSettingsDto> & { smtpPassword?: string }): Observable<EmailSettingsDto> {
    return this.http.put<EmailSettingsDto>('/api/email-settings', payload);
  }
}
