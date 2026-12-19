export interface MaskedVaultTokenDto {
  masked: string;
  updatedAt: string;
}

export interface SensitiveIdentityDto {
  dateOfBirth?: string;
  streetAddress?: string;
  postalCode?: string;
  phones?: string[];
  ips?: string[];
  ssn?: MaskedVaultTokenDto;
  passport?: MaskedVaultTokenDto;
  govId?: MaskedVaultTokenDto;
}

export interface FamilyMemberDto {
  id: string;
  role: 'admin' | 'member';
  fullName: string;
  relationship: string;
  privacyEmail: string;
  jurisdiction: string;
  city: string;
  region: string;
  aliases: string[];
  sensitiveIdentity?: SensitiveIdentityDto;
}

export interface DataBrokerDto {
  id: string;
  name: string;
  privacyEmail: string;
  optOutUrl: string;
  searchUrlTemplate?: string | null;
  category: string;
  registries: string[];
}

export interface CorrespondenceEntryDto {
  id: string;
  direction: 'outbound' | 'inbound' | 'system' | 'error';
  timestamp: string;
  subject: string;
  body: string;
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
  lastError?: string | null;
  lastErrorAt?: string | null;
  correspondence?: CorrespondenceEntryDto[];
}

export interface RequestMessagePreviewDto {
  requestId: string;
  referenceId: string;
  brokerName: string;
  fromEmail: string;
  toEmail: string;
  subject: string;
  body: string;
}

export interface BrokerScanResultDto {
  brokerId: string;
  brokerName: string;
  category: string;
  status: string;
  checkedUrl: string;
  httpStatus: number | null;
  matchedFields: string[];
  matchCount: number;
  snippets: string[];
  note: string;
  checkedAt: string;
}

export interface BrokerScanRunDto {
  id: string;
  memberId: string;
  memberName: string;
  completedAt: string;
  totalChecked: number;
  foundCount: number;
  manualCheckCount: number;
  privateBrokerCount: number;
  notFoundCount: number;
  errorCount: number;
  results: BrokerScanResultDto[];
}

export interface BreachDetailDto {
  name: string;
  domain: string;
  industry: string;
  breachYear: string;
  exposedRecords: number;
  exposedData: string[];
  passwordRisk: string;
  verified: boolean;
  details: string;
  references: string;
  source: string;
}

export interface BreachScanRunDto {
  id: string;
  memberId: string;
  query: string;
  queryType: string;
  email: string;
  checkedAt: string;
  breachCount: number;
  pasteCount: number;
  stealerCount: number;
  riskLabel: string;
  riskScore: number;
  exposedDataClasses: string[];
  sourcesChecked: string[];
  breaches: BreachDetailDto[];
}

export interface SensitiveCategoryMetaDto {
  id: string;
  label: string;
  shortLabel: string;
  description: string;
}

export interface ProtectionStepDto {
  id: string;
  title: string;
  summary: string;
  category: string;
  actionUrl: string;
  actionLabel: string;
  priority: 'High' | 'Recommended';
  triggeredByCount: number;
  completed: boolean;
}

export interface BreachStateDto {
  scans: BreachScanRunDto[];
  resolvedBreaches: Record<string, string[]>;
  completedProtectionSteps: string[];
  categoryCounts: Record<string, number>;
  categories: SensitiveCategoryMetaDto[];
  protectionPlan: ProtectionStepDto[];
}

export interface CatalogBreachEntryDto {
  name: string;
  title: string;
  domain: string;
  breachDate: string;
  breachYear: string;
  pwnCount: number;
  description: string;
  dataClasses: string[];
  categories: string[];
  isVerified: boolean;
  isSensitive: boolean;
}

export interface CatalogResponseDto {
  source: string;
  totalCatalogCount: number;
  filteredCount: number;
  categoryTotals: Record<string, number>;
  entries: CatalogBreachEntryDto[];
}

export interface ReplyClassificationDto {
  excuseType: string;
  label: string;
  plainExplanation: string;
  recommendedStatus: string;
  extractedTicketId: string | null;
  rebuttalSubject: string;
  rebuttalBody: string;
  regulatorName: string;
  regulatorUrl: string;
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

export interface ProfileUpdatePayload {
  fullName: string;
  privacyEmail: string;
  jurisdiction: string;
  city: string;
  region: string;
  aliases: string[];
  dateOfBirth: string;
  streetAddress: string;
  postalCode: string;
  phones: string[];
  ips: string[];
  ssnInput?: string;
  passportInput?: string;
  govIdInput?: string;
  clearSsn?: boolean;
  clearPassport?: boolean;
  clearGovId?: boolean;
}

export const JURISDICTION_OPTIONS: ReadonlyArray<{ code: string; label: string }> = [
  { code: 'US-CA', label: 'California (CCPA / CPRA)' },
  { code: 'EU', label: 'European Union (GDPR)' },
  { code: 'UK', label: 'United Kingdom (UK GDPR)' },
  { code: 'US-TX', label: 'Texas (TDPSA)' },
  { code: 'US-OR', label: 'Oregon (OCPA)' },
  { code: 'US-VA', label: 'Virginia (VCDPA)' },
  { code: 'CA', label: 'Canada (PIPEDA)' },
  { code: 'BR', label: 'Brazil (LGPD)' },
];

export const BROKER_CATEGORIES: ReadonlyArray<string> = [
  'People Search',
  'Consumer Marketing',
  'Identity Graph',
  'B2B Intelligence',
  'Risk & Background',
];

export const EMAIL_PROVIDER_PRESETS: Record<
  string,
  { smtpHost: string; smtpPort: number; smtpSecurity: string; imapHost: string; imapPort: number; imapSecurity: string }
> = {
  gmail: { smtpHost: 'smtp.gmail.com', smtpPort: 587, smtpSecurity: 'STARTTLS', imapHost: 'imap.gmail.com', imapPort: 993, imapSecurity: 'SSL_TLS' },
  fastmail: { smtpHost: 'smtp.fastmail.com', smtpPort: 465, smtpSecurity: 'SSL_TLS', imapHost: 'imap.fastmail.com', imapPort: 993, imapSecurity: 'SSL_TLS' },
  proton_bridge: { smtpHost: 'host.docker.internal', smtpPort: 1025, smtpSecurity: 'STARTTLS', imapHost: 'host.docker.internal', imapPort: 1143, imapSecurity: 'STARTTLS' },
  outlook: { smtpHost: 'smtp-mail.outlook.com', smtpPort: 587, smtpSecurity: 'STARTTLS', imapHost: 'outlook.office365.com', imapPort: 993, imapSecurity: 'SSL_TLS' },
  zoho: { smtpHost: 'smtp.zoho.com', smtpPort: 465, smtpSecurity: 'SSL_TLS', imapHost: 'imap.zoho.com', imapPort: 993, imapSecurity: 'SSL_TLS' },
};
