export type MemberRole = 'admin' | 'member';

export interface MaskedToken {
  masked: string;
  salt: string;
  hash: string;
  updatedAt: string;
}

export interface SensitiveIdentityStored {
  dateOfBirth?: string;
  streetAddress?: string;
  postalCode?: string;
  phones?: string[];
  ips?: string[];
  ssn?: MaskedToken;
  passport?: MaskedToken;
  govId?: MaskedToken;
}

export interface SensitiveIdentityPublic {
  dateOfBirth?: string;
  streetAddress?: string;
  postalCode?: string;
  phones?: string[];
  ips?: string[];
  ssn?: { masked: string; updatedAt: string };
  passport?: { masked: string; updatedAt: string };
  govId?: { masked: string; updatedAt: string };
}

export interface FamilyMemberRow {
  id: string;
  role: MemberRole;
  full_name: string;
  relationship: string;
  privacy_email: string;
  password_hash: string;
  jurisdiction: string;
  city: string;
  region: string;
  aliases: string[];
  sensitive_identity: SensitiveIdentityStored;
  created_at: string;
}

export interface DataBrokerRow {
  id: string;
  name: string;
  privacy_email: string;
  opt_out_url: string;
  search_url_template: string | null;
  category: string;
  registries: string[];
  supports_email_opt_out: boolean;
  typical_difficulty: string;
  notes: string;
}

export interface BrokerSyncConfigRow {
  id: number;
  github_json_url: string;
  last_synced_at: string | null;
  last_added_count: number;
  last_updated_count: number;
}

export interface BrokerScanResult {
  brokerId: string;
  brokerName: string;
  category: string;
  status: 'found' | 'manual_check' | 'private_broker' | 'not_found' | 'error';
  checkedUrl: string;
  httpStatus: number | null;
  pageTitle: string;
  matchedFields: string[];
  matchCount: number;
  snippets: string[];
  note: string;
  checkedAt: string;
}

export interface BrokerScanRow {
  id: string;
  member_id: string;
  member_name: string;
  started_at: string;
  completed_at: string;
  total_checked: number;
  found_count: number;
  manual_check_count: number;
  private_broker_count: number;
  not_found_count: number;
  error_count: number;
  results: BrokerScanResult[];
}

export interface BreachDetail {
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

export interface BreachScanRow {
  id: string;
  member_id: string;
  query: string;
  query_type: string;
  checked_at: string;
  breach_count: number;
  paste_count: number;
  stealer_count: number;
  risk_label: string;
  risk_score: number;
  exposed_data_classes: string[];
  sources_checked: string[];
  breaches: BreachDetail[];
}

export interface ResolvedBreachRow {
  id: string;
  member_id: string;
  query_key: string;
  breach_name: string;
  resolved_at: string;
}

export interface CompletedProtectionStepRow {
  id: string;
  member_id: string;
  step_id: string;
  completed_at: string;
}

export interface CorrespondenceLogRow {
  id: string;
  request_id: string;
  direction: 'outbound' | 'inbound' | 'system' | 'error';
  timestamp: string;
  subject: string;
  body: string;
  excuse_type: string | null;
  message_id: string | null;
}

export interface RemovalRequestRow {
  id: string;
  reference_id: string;
  member_id: string;
  broker_id: string;
  status: string;
  sent_at: string | null;
  last_activity_at: string;
  deadline_at: string | null;
  follow_up_count: number;
  broker_ticket_id: string | null;
  last_excuse_type: string | null;
  last_error: string | null;
  last_error_at: string | null;
}

export interface RemovalRequestWithLogs extends RemovalRequestRow {
  correspondence: CorrespondenceLogRow[];
}

export interface EmailSettingsRow {
  id: number;
  mode: 'provider' | 'host_server' | 'container_mailserver';
  provider_key: string;
  smtp_host: string;
  smtp_port: number;
  smtp_security: 'STARTTLS' | 'SSL_TLS' | 'NONE';
  smtp_username: string;
  smtp_password_encrypted: string | null;
  imap_host: string;
  imap_port: number;
  imap_security: 'SSL_TLS' | 'STARTTLS' | 'NONE';
  imap_folder: string;
  imap_poll_minutes: number;
  imap_use_body_peek: boolean;
  batch_delay_seconds: number;
  daily_send_limit: number;
  container_domain: string;
  container_hostname: string;
  container_dkim_selector: string;
  container_enable_spf_dkim: boolean;
  container_enable_imap: boolean;
  last_verified_at: string | null;
}

export interface CatalogEntry {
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

export interface SensitiveCategoryMeta {
  id: string;
  label: string;
  shortLabel: string;
  description: string;
}

export interface ProtectionStepTemplate {
  id: string;
  title: string;
  summary: string;
  category: string;
  actionUrl: string;
  actionLabel: string;
}

export interface ProtectionStepItem extends ProtectionStepTemplate {
  priority: 'High' | 'Recommended';
  triggeredByCount: number;
  completed: boolean;
}

export interface BreachScanRun {
  query: string;
  queryType: string;
  email: string;
  memberId: string | null;
  checkedAt: string;
  breachCount: number;
  pasteCount: number;
  stealerCount: number;
  riskLabel: string;
  riskScore: number;
  exposedDataClasses: string[];
  sourcesChecked: string[];
  breaches: BreachDetail[];
}

export interface ImapReplyMessage {
  message_id: string;
  reference_id: string | null;
  from: string;
  to: string[];
  subject: string;
  body: string;
}

export interface ImapListenerStatus {
  enabled: boolean;
  pollMinutes: number;
  lastCheckedAt: string | null;
  lastMatchedCount: number;
  lastError: string | null;
}

export interface RefreshTokenRow {
  token_hash: string;
  member_id: string;
  expires_at: string;
  created_at: string;
}

