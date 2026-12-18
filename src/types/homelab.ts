export type JurisdictionCode =
  | 'US-CA'
  | 'EU'
  | 'UK'
  | 'US-TX'
  | 'US-OR'
  | 'US-VA'
  | 'CA'
  | 'BR';

export interface JurisdictionSpec {
  code: JurisdictionCode;
  label: string;
  lawName: string;
  citation: string;
  statutoryDays: number;
  regulatorName: string;
  regulatorUrl: string;
  idRuleSummary: string;
}

export interface FamilyMember {
  id: string;
  fullName: string;
  relationship: string;
  privacyEmail: string;
  jurisdiction: JurisdictionCode;
  city: string;
  region: string;
  aliases: string[];
  createdAt: string;
}

export type BrokerRegistrySource = 'CA CPPA' | 'TX Registry' | 'OR Registry' | 'VT Registry';
export type BrokerCategory =
  | 'People Search'
  | 'Consumer Marketing'
  | 'Identity Graph'
  | 'B2B Intelligence'
  | 'Risk & Background';

export interface DataBroker {
  id: string;
  name: string;
  privacyEmail: string;
  optOutUrl: string;
  category: BrokerCategory;
  registries: BrokerRegistrySource[];
  supportsEmailOptOut: boolean;
  typicalDifficulty: 'Low' | 'Medium' | 'High';
  notes: string;
}

export type RemovalStatus =
  | 'queued'
  | 'sent'
  | 'acknowledged'
  | 'rebuttal_needed'
  | 'rebuttal_sent'
  | 'overdue'
  | 'final_notice'
  | 'confirmed_removed'
  | 'regulator_escalated';

export type ExcuseType =
  | 'id_verification_stall'
  | 'web_form_deflection'
  | 'no_record_found'
  | 'legitimate_interest_refusal'
  | 'compliance_confirmed'
  | 'auto_acknowledgement'
  | 'needs_manual_review';

export interface CorrespondenceEntry {
  id: string;
  direction: 'outbound' | 'inbound';
  timestamp: string;
  subject: string;
  body: string;
  excuseType?: ExcuseType;
}

export interface RemovalRequest {
  id: string;
  referenceId: string;
  memberId: string;
  brokerId: string;
  status: RemovalStatus;
  sentAt: string | null;
  lastActivityAt: string;
  deadlineAt: string | null;
  followUpCount: number;
  brokerTicketId: string | null;
  lastExcuseType: ExcuseType | null;
  correspondence: CorrespondenceEntry[];
}

export interface ExcuseAnalysisResult {
  excuseType: ExcuseType;
  label: string;
  plainExplanation: string;
  recommendedStatus: RemovalStatus;
  extractedTicketId: string | null;
  rebuttalSubject: string;
  rebuttalBody: string;
  regulatorName: string;
  regulatorUrl: string;
}

export type EmailTransportMode = 'provider' | 'host_server' | 'container_mailserver';
export type EmailProviderKey =
  | 'gmail'
  | 'fastmail'
  | 'proton_bridge'
  | 'outlook'
  | 'zoho'
  | 'custom';

export interface EmailSettings {
  mode: EmailTransportMode;
  providerKey: EmailProviderKey;
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: 'STARTTLS' | 'SSL_TLS' | 'NONE';
  smtpUsername: string;
  hasPassword: boolean;
  imapHost: string;
  imapPort: number;
  imapSecurity: 'SSL_TLS' | 'STARTTLS' | 'NONE';
  imapFolder: string;
  imapPollMinutes: number;
  imapUseBodyPeek: boolean;
  batchDelaySeconds: number;
  dailySendLimit: number;
  // Container mailserver (docker-mailserver) settings
  containerDomain: string;
  containerHostname: string;
  containerDkimSelector: string;
  containerEnableSpfDkim: boolean;
  containerEnableImap: boolean;
  lastVerifiedAt: string | null;
}

export interface EmailSettingsInput extends Omit<EmailSettings, 'hasPassword' | 'lastVerifiedAt'> {
  smtpPassword?: string;
}
