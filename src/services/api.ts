import type {
  DataBroker,
  EmailSettings,
  EmailSettingsInput,
  ExcuseAnalysisResult,
  FamilyMember,
  JurisdictionCode,
  RemovalRequest,
} from '../types/homelab';

export interface AppBootstrapState {
  members: FamilyMember[];
  brokers: DataBroker[];
  requests: RemovalRequest[];
  emailSettings: EmailSettings;
}

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : `Request failed (${response.status})`);
  }
  return data as T;
}

export const homelabApi = {
  getState: () => jsonFetch<AppBootstrapState>('/api/state'),

  createMember: (payload: {
    fullName: string;
    relationship: string;
    privacyEmail: string;
    jurisdiction: JurisdictionCode;
    city: string;
    region: string;
    aliases: string[];
    queueStarterBrokers: boolean;
  }) =>
    jsonFetch<{ member: FamilyMember; requests: RemovalRequest[] }>('/api/members', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteMember: (id: string) =>
    jsonFetch<{ deleted: string }>(`/api/members/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  queueBrokers: (memberId: string, brokerIds: string[]) =>
    jsonFetch<{ addedCount: number; requests: RemovalRequest[] }>('/api/requests/queue', {
      method: 'POST',
      body: JSON.stringify({ memberId, brokerIds }),
    }),

  sendRequest: (requestId: string, customBody?: string) =>
    jsonFetch<{ request: RemovalRequest }>(`/api/requests/${encodeURIComponent(requestId)}/send`, {
      method: 'POST',
      body: JSON.stringify({ customBody }),
    }),

  sendRebuttal: (requestId: string, subject: string, body: string) =>
    jsonFetch<{ request: RemovalRequest }>(
      `/api/requests/${encodeURIComponent(requestId)}/rebuttal`,
      {
        method: 'POST',
        body: JSON.stringify({ subject, body }),
      },
    ),

  markRemoved: (requestId: string) =>
    jsonFetch<{ request: RemovalRequest }>(
      `/api/requests/${encodeURIComponent(requestId)}/mark-removed`,
      { method: 'POST' },
    ),

  chaseQuietBrokers: (memberId: string) =>
    jsonFetch<{ chasedCount: number; chasedIds: string[]; requests: RemovalRequest[] }>(
      '/api/requests/chase',
      {
        method: 'POST',
        body: JSON.stringify({ memberId }),
      },
    ),

  classifyReply: (requestId: string, replyText: string, applyUpdate: boolean) =>
    jsonFetch<{ analysis: ExcuseAnalysisResult; request: RemovalRequest }>('/api/replies/classify', {
      method: 'POST',
      body: JSON.stringify({ requestId, replyText, applyUpdate }),
    }),

  saveEmailSettings: (payload: EmailSettingsInput) =>
    jsonFetch<EmailSettings>('/api/email-settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  testEmailSettings: (payload: EmailSettingsInput) =>
    jsonFetch<{ ok: boolean; verifiedAt: string; summary: string }>('/api/email-settings/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
