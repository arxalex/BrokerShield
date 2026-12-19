import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { loadDefaultBrokers } from './broker-engine.js';
import type {
  BreachScanRow,
  BrokerScanRow,
  BrokerSyncConfigRow,
  CompletedProtectionStepRow,
  CorrespondenceLogRow,
  DataBrokerRow,
  EmailSettingsRow,
  FamilyMemberRow,
  RefreshTokenRow,
  RemovalRequestRow,
  RemovalRequestWithLogs,
  ResolvedBreachRow,
} from './types.js';

export interface Repository {
  kind: 'postgres' | 'local-json';
  init(): Promise<void>;
  close(): Promise<void>;

  // Members
  countMembers(): Promise<number>;
  countAdmins(): Promise<number>;
  getMemberById(id: string): Promise<FamilyMemberRow | null>;
  getMemberByEmail(email: string): Promise<FamilyMemberRow | null>;
  listMembers(): Promise<FamilyMemberRow[]>;
  insertMember(member: FamilyMemberRow): Promise<FamilyMemberRow>;
  updateMember(member: FamilyMemberRow): Promise<FamilyMemberRow>;
  deleteMember(id: string): Promise<void>;

  // Brokers
  listBrokers(): Promise<DataBrokerRow[]>;
  getBrokerById(id: string): Promise<DataBrokerRow | null>;
  findBrokerByNameInsensitive(name: string): Promise<DataBrokerRow | null>;
  upsertBroker(broker: DataBrokerRow): Promise<DataBrokerRow>;
  deleteBroker(id: string): Promise<void>;
  getBrokerSyncConfig(): Promise<BrokerSyncConfigRow>;
  saveBrokerSyncConfig(cfg: BrokerSyncConfigRow): Promise<void>;

  // Removal Requests & Correspondence
  listRequests(memberId?: string): Promise<RemovalRequestWithLogs[]>;
  getRequestById(id: string): Promise<RemovalRequestWithLogs | null>;
  getRequestByReferenceId(refId: string): Promise<RemovalRequestWithLogs | null>;
  getRequestByMemberAndBroker(memberId: string, brokerId: string): Promise<RemovalRequestRow | null>;
  listActiveRequests(): Promise<RemovalRequestWithLogs[]>;
  listQueuedRequests(memberId?: string): Promise<RemovalRequestWithLogs[]>;
  listChaseableRequests(memberId?: string): Promise<RemovalRequestWithLogs[]>;
  insertRequest(req: RemovalRequestRow): Promise<void>;
  updateRequest(req: RemovalRequestRow): Promise<void>;
  insertLog(log: CorrespondenceLogRow): Promise<void>;

  // Broker Live Scans
  listScans(memberId?: string, limit?: number): Promise<BrokerScanRow[]>;
  replaceMemberScans(memberId: string, scan: BrokerScanRow): Promise<void>;

  // Breach Monitoring
  listBreachScans(memberId: string): Promise<BreachScanRow[]>;
  getBreachScan(memberId: string, query: string): Promise<BreachScanRow | null>;
  upsertBreachScan(scan: BreachScanRow): Promise<void>;
  listResolvedBreaches(memberId: string): Promise<ResolvedBreachRow[]>;
  setBreachResolved(memberId: string, queryKey: string, breachName: string, resolved: boolean, newId: string): Promise<void>;
  listCompletedProtectionSteps(memberId: string): Promise<CompletedProtectionStepRow[]>;
  setProtectionStepCompleted(memberId: string, stepId: string, completed: boolean, newId: string): Promise<void>;

  // Email Settings
  getEmailSettings(): Promise<EmailSettingsRow>;
  saveEmailSettings(settings: EmailSettingsRow): Promise<EmailSettingsRow>;

  // Refresh Tokens (JWT rotation)
  saveRefreshToken(row: RefreshTokenRow): Promise<void>;
  getRefreshToken(tokenHash: string): Promise<RefreshTokenRow | null>;
  deleteRefreshToken(tokenHash: string): Promise<void>;
  deleteMemberRefreshTokens(memberId: string): Promise<void>;
  purgeExpiredRefreshTokens(): Promise<void>;
}

function defaultEmailSettings(): EmailSettingsRow {
  const modeEnv = process.env.DEFAULT_MAIL_MODE;
  const mode: EmailSettingsRow['mode'] =
    modeEnv === 'host_server' || modeEnv === 'container_mailserver' ? modeEnv : 'provider';
  return {
    id: 1,
    mode,
    provider_key: 'gmail',
    smtp_host: 'smtp.gmail.com',
    smtp_port: 587,
    smtp_security: 'STARTTLS',
    smtp_username: '',
    smtp_password_encrypted: null,
    imap_host: 'imap.gmail.com',
    imap_port: 993,
    imap_security: 'SSL_TLS',
    imap_folder: 'INBOX',
    imap_poll_minutes: 15,
    imap_use_body_peek: true,
    batch_delay_seconds: 20,
    daily_send_limit: 35,
    container_domain: '',
    container_hostname: '',
    container_dkim_selector: 'bs2026',
    container_enable_spf_dkim: true,
    container_enable_imap: true,
    last_verified_at: null,
  };
}

function defaultBrokerSyncConfig(): BrokerSyncConfigRow {
  return {
    id: 1,
    github_json_url: (process.env.BROKERS_SYNC_URL || '').trim(),
    last_synced_at: null,
    last_added_count: 0,
    last_updated_count: 0,
  };
}

function iso(v: unknown): string {
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'string') return v;
  return new Date().toISOString();
}

function isoNullable(v: unknown): string | null {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString();
  return typeof v === 'string' ? v : null;
}

// --- PostgreSQL Implementation (Docker Compose / Production) ---

export class PostgresRepository implements Repository {
  kind: 'postgres' = 'postgres';
  private pool: pg.Pool;

  constructor(databaseUrl: string) {
    // Strip SQLAlchemy-style dialect prefix if passed from existing compose .env
    const normalized = databaseUrl.replace(/^postgresql\+psycopg:\/\//i, 'postgresql://');
    this.pool = new pg.Pool({ connectionString: normalized, max: 12 });
  }

  async init(): Promise<void> {
    const schemaStatements = [
      `CREATE TABLE IF NOT EXISTS family_members (
        id VARCHAR(64) PRIMARY KEY,
        role VARCHAR(16) NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
        full_name VARCHAR(160) NOT NULL,
        relationship VARCHAR(64) NOT NULL DEFAULT 'Family',
        privacy_email VARCHAR(255) NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        jurisdiction VARCHAR(16) NOT NULL DEFAULT 'US-CA',
        city VARCHAR(120) NOT NULL DEFAULT '',
        region VARCHAR(120) NOT NULL DEFAULT '',
        aliases JSONB NOT NULL DEFAULT '[]'::jsonb,
        sensitive_identity JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `ALTER TABLE family_members ADD COLUMN IF NOT EXISTS sensitive_identity JSONB NOT NULL DEFAULT '{}'::jsonb`,
      `CREATE TABLE IF NOT EXISTS data_brokers (
        id VARCHAR(64) PRIMARY KEY,
        name VARCHAR(180) NOT NULL,
        privacy_email VARCHAR(255) NOT NULL,
        opt_out_url TEXT NOT NULL,
        search_url_template TEXT NULL,
        category VARCHAR(64) NOT NULL,
        registries JSONB NOT NULL DEFAULT '[]'::jsonb,
        supports_email_opt_out BOOLEAN NOT NULL DEFAULT TRUE,
        typical_difficulty VARCHAR(16) NOT NULL DEFAULT 'Medium',
        notes TEXT NOT NULL DEFAULT ''
      )`,
      `CREATE TABLE IF NOT EXISTS broker_sync_config (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        github_json_url TEXT NOT NULL DEFAULT '',
        last_synced_at TIMESTAMPTZ NULL,
        last_added_count INTEGER NOT NULL DEFAULT 0,
        last_updated_count INTEGER NOT NULL DEFAULT 0
      )`,
      `CREATE TABLE IF NOT EXISTS broker_scans (
        id VARCHAR(64) PRIMARY KEY,
        member_id VARCHAR(64) NOT NULL REFERENCES family_members(id) ON DELETE CASCADE,
        member_name VARCHAR(160) NOT NULL,
        started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        total_checked INTEGER NOT NULL DEFAULT 0,
        found_count INTEGER NOT NULL DEFAULT 0,
        manual_check_count INTEGER NOT NULL DEFAULT 0,
        private_broker_count INTEGER NOT NULL DEFAULT 0,
        not_found_count INTEGER NOT NULL DEFAULT 0,
        error_count INTEGER NOT NULL DEFAULT 0,
        results JSONB NOT NULL DEFAULT '[]'::jsonb
      )`,
      `CREATE TABLE IF NOT EXISTS breach_scans (
        id VARCHAR(64) PRIMARY KEY,
        member_id VARCHAR(64) NOT NULL REFERENCES family_members(id) ON DELETE CASCADE,
        query VARCHAR(255) NOT NULL,
        query_type VARCHAR(24) NOT NULL DEFAULT 'email',
        checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        breach_count INTEGER NOT NULL DEFAULT 0,
        paste_count INTEGER NOT NULL DEFAULT 0,
        stealer_count INTEGER NOT NULL DEFAULT 0,
        risk_label VARCHAR(16) NOT NULL DEFAULT 'Clean',
        risk_score INTEGER NOT NULL DEFAULT 0,
        exposed_data_classes JSONB NOT NULL DEFAULT '[]'::jsonb,
        sources_checked JSONB NOT NULL DEFAULT '[]'::jsonb,
        breaches JSONB NOT NULL DEFAULT '[]'::jsonb,
        UNIQUE (member_id, query)
      )`,
      `CREATE TABLE IF NOT EXISTS resolved_breaches (
        id VARCHAR(64) PRIMARY KEY,
        member_id VARCHAR(64) NOT NULL REFERENCES family_members(id) ON DELETE CASCADE,
        query_key VARCHAR(255) NOT NULL,
        breach_name VARCHAR(255) NOT NULL,
        resolved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (member_id, query_key, breach_name)
      )`,
      `CREATE TABLE IF NOT EXISTS completed_protection_steps (
        id VARCHAR(64) PRIMARY KEY,
        member_id VARCHAR(64) NOT NULL REFERENCES family_members(id) ON DELETE CASCADE,
        step_id VARCHAR(64) NOT NULL,
        completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (member_id, step_id)
      )`,
      `CREATE TABLE IF NOT EXISTS removal_requests (
        id VARCHAR(64) PRIMARY KEY,
        reference_id VARCHAR(32) NOT NULL UNIQUE,
        member_id VARCHAR(64) NOT NULL REFERENCES family_members(id) ON DELETE CASCADE,
        broker_id VARCHAR(64) NOT NULL REFERENCES data_brokers(id) ON DELETE CASCADE,
        status VARCHAR(32) NOT NULL DEFAULT 'queued',
        sent_at TIMESTAMPTZ NULL,
        last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        deadline_at TIMESTAMPTZ NULL,
        follow_up_count INTEGER NOT NULL DEFAULT 0,
        broker_ticket_id VARCHAR(64) NULL,
        last_excuse_type VARCHAR(64) NULL,
        last_error TEXT NULL,
        last_error_at TIMESTAMPTZ NULL,
        UNIQUE (member_id, broker_id)
      )`,
      `CREATE TABLE IF NOT EXISTS correspondence_logs (
        id VARCHAR(64) PRIMARY KEY,
        request_id VARCHAR(64) NOT NULL REFERENCES removal_requests(id) ON DELETE CASCADE,
        direction VARCHAR(16) NOT NULL CHECK (direction IN ('outbound', 'inbound', 'system', 'error')),
        timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        subject TEXT NOT NULL,
        body TEXT NOT NULL,
        excuse_type VARCHAR(64) NULL,
        message_id VARCHAR(255) NULL
      )`,
      `ALTER TABLE correspondence_logs ADD COLUMN IF NOT EXISTS message_id VARCHAR(255) NULL`,
      `CREATE TABLE IF NOT EXISTS email_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        mode VARCHAR(32) NOT NULL DEFAULT 'provider',
        provider_key VARCHAR(32) NOT NULL DEFAULT 'gmail',
        smtp_host VARCHAR(255) NOT NULL DEFAULT 'smtp.gmail.com',
        smtp_port INTEGER NOT NULL DEFAULT 587,
        smtp_security VARCHAR(16) NOT NULL DEFAULT 'STARTTLS',
        smtp_username VARCHAR(255) NOT NULL DEFAULT '',
        smtp_password_encrypted TEXT NULL,
        imap_host VARCHAR(255) NOT NULL DEFAULT 'imap.gmail.com',
        imap_port INTEGER NOT NULL DEFAULT 993,
        imap_security VARCHAR(16) NOT NULL DEFAULT 'SSL_TLS',
        imap_folder VARCHAR(120) NOT NULL DEFAULT 'INBOX',
        imap_poll_minutes INTEGER NOT NULL DEFAULT 15,
        imap_use_body_peek BOOLEAN NOT NULL DEFAULT TRUE,
        batch_delay_seconds INTEGER NOT NULL DEFAULT 20,
        daily_send_limit INTEGER NOT NULL DEFAULT 35,
        container_domain VARCHAR(255) NOT NULL DEFAULT '',
        container_hostname VARCHAR(255) NOT NULL DEFAULT '',
        container_dkim_selector VARCHAR(32) NOT NULL DEFAULT 'bs2026',
        container_enable_spf_dkim BOOLEAN NOT NULL DEFAULT TRUE,
        container_enable_imap BOOLEAN NOT NULL DEFAULT TRUE,
        last_verified_at TIMESTAMPTZ NULL
      )`,
      `CREATE TABLE IF NOT EXISTS refresh_tokens (
        token_hash VARCHAR(64) PRIMARY KEY,
        member_id VARCHAR(64) NOT NULL REFERENCES family_members(id) ON DELETE CASCADE,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_removal_requests_member ON removal_requests(member_id)`,
      `CREATE INDEX IF NOT EXISTS idx_removal_requests_status ON removal_requests(status)`,
      `CREATE INDEX IF NOT EXISTS idx_correspondence_request ON correspondence_logs(request_id)`,
      `CREATE INDEX IF NOT EXISTS idx_broker_scans_member ON broker_scans(member_id)`,
      `CREATE INDEX IF NOT EXISTS idx_breach_scans_member ON breach_scans(member_id)`,
      `CREATE INDEX IF NOT EXISTS idx_resolved_breaches_member ON resolved_breaches(member_id)`,
      `CREATE INDEX IF NOT EXISTS idx_protection_steps_member ON completed_protection_steps(member_id)`,
      `CREATE INDEX IF NOT EXISTS idx_refresh_tokens_member ON refresh_tokens(member_id)`,
    ];
    for (const stmt of schemaStatements) {
      await this.pool.query(stmt);
    }

    const catalog = loadDefaultBrokers();
    for (const item of catalog) {
      await this.pool.query(
        `INSERT INTO data_brokers (id, name, privacy_email, opt_out_url, search_url_template, category, registries, supports_email_opt_out, typical_difficulty, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10)
         ON CONFLICT (id) DO NOTHING`,
        [
          item.id,
          item.name,
          item.privacy_email,
          item.opt_out_url,
          item.search_url_template,
          item.category,
          JSON.stringify(item.registries),
          item.supports_email_opt_out,
          item.typical_difficulty,
          item.notes,
        ],
      );
    }

    const defEmail = defaultEmailSettings();
    await this.pool.query(
      `INSERT INTO email_settings (id, mode) VALUES (1, $1) ON CONFLICT (id) DO NOTHING`,
      [defEmail.mode],
    );
    const defSync = defaultBrokerSyncConfig();
    await this.pool.query(
      `INSERT INTO broker_sync_config (id, github_json_url) VALUES (1, $1) ON CONFLICT (id) DO NOTHING`,
      [defSync.github_json_url],
    );
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  private mapMember(r: Record<string, unknown>): FamilyMemberRow {
    return {
      id: String(r.id),
      role: r.role === 'admin' ? 'admin' : 'member',
      full_name: String(r.full_name),
      relationship: String(r.relationship || 'Family'),
      privacy_email: String(r.privacy_email),
      password_hash: String(r.password_hash),
      jurisdiction: String(r.jurisdiction || 'US-CA'),
      city: String(r.city || ''),
      region: String(r.region || ''),
      aliases: Array.isArray(r.aliases) ? r.aliases.map(String) : [],
      sensitive_identity: (r.sensitive_identity && typeof r.sensitive_identity === 'object' ? r.sensitive_identity : {}) as FamilyMemberRow['sensitive_identity'],
      created_at: iso(r.created_at),
    };
  }

  private mapBroker(r: Record<string, unknown>): DataBrokerRow {
    return {
      id: String(r.id),
      name: String(r.name),
      privacy_email: String(r.privacy_email),
      opt_out_url: String(r.opt_out_url),
      search_url_template: r.search_url_template ? String(r.search_url_template) : null,
      category: String(r.category),
      registries: Array.isArray(r.registries) ? r.registries.map(String) : [],
      supports_email_opt_out: Boolean(r.supports_email_opt_out),
      typical_difficulty: String(r.typical_difficulty || 'Medium'),
      notes: String(r.notes || ''),
    };
  }

  private mapRequest(r: Record<string, unknown>): RemovalRequestRow {
    return {
      id: String(r.id),
      reference_id: String(r.reference_id),
      member_id: String(r.member_id),
      broker_id: String(r.broker_id),
      status: String(r.status),
      sent_at: isoNullable(r.sent_at),
      last_activity_at: iso(r.last_activity_at),
      deadline_at: isoNullable(r.deadline_at),
      follow_up_count: Number(r.follow_up_count || 0),
      broker_ticket_id: r.broker_ticket_id ? String(r.broker_ticket_id) : null,
      last_excuse_type: r.last_excuse_type ? String(r.last_excuse_type) : null,
      last_error: r.last_error ? String(r.last_error) : null,
      last_error_at: isoNullable(r.last_error_at),
    };
  }

  private mapLog(r: Record<string, unknown>): CorrespondenceLogRow {
    return {
      id: String(r.id),
      request_id: String(r.request_id),
      direction: r.direction as CorrespondenceLogRow['direction'],
      timestamp: iso(r.timestamp),
      subject: String(r.subject),
      body: String(r.body),
      excuse_type: r.excuse_type ? String(r.excuse_type) : null,
      message_id: r.message_id ? String(r.message_id) : null,
    };
  }

  private async attachLogs(rows: RemovalRequestRow[]): Promise<RemovalRequestWithLogs[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const { rows: logRows } = await this.pool.query(
      `SELECT * FROM correspondence_logs WHERE request_id = ANY($1::text[]) ORDER BY timestamp ASC`,
      [ids],
    );
    const byReq = new Map<string, CorrespondenceLogRow[]>();
    for (const lr of logRows) {
      const log = this.mapLog(lr);
      const list = byReq.get(log.request_id) ?? [];
      list.push(log);
      byReq.set(log.request_id, list);
    }
    return rows.map((r) => ({ ...r, correspondence: byReq.get(r.id) ?? [] }));
  }

  async countMembers(): Promise<number> {
    const { rows } = await this.pool.query(`SELECT COUNT(*)::int AS cnt FROM family_members`);
    return Number(rows[0]?.cnt ?? 0);
  }

  async countAdmins(): Promise<number> {
    const { rows } = await this.pool.query(`SELECT COUNT(*)::int AS cnt FROM family_members WHERE role = 'admin'`);
    return Number(rows[0]?.cnt ?? 0);
  }

  async getMemberById(id: string): Promise<FamilyMemberRow | null> {
    const { rows } = await this.pool.query(`SELECT * FROM family_members WHERE id = $1`, [id]);
    return rows[0] ? this.mapMember(rows[0]) : null;
  }

  async getMemberByEmail(email: string): Promise<FamilyMemberRow | null> {
    const { rows } = await this.pool.query(`SELECT * FROM family_members WHERE privacy_email = $1`, [email.toLowerCase()]);
    return rows[0] ? this.mapMember(rows[0]) : null;
  }

  async listMembers(): Promise<FamilyMemberRow[]> {
    const { rows } = await this.pool.query(`SELECT * FROM family_members ORDER BY created_at ASC`);
    return rows.map((r) => this.mapMember(r));
  }

  async insertMember(m: FamilyMemberRow): Promise<FamilyMemberRow> {
    const { rows } = await this.pool.query(
      `INSERT INTO family_members (id, role, full_name, relationship, privacy_email, password_hash, jurisdiction, city, region, aliases, sensitive_identity, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12)
       RETURNING *`,
      [
        m.id,
        m.role,
        m.full_name,
        m.relationship,
        m.privacy_email,
        m.password_hash,
        m.jurisdiction,
        m.city,
        m.region,
        JSON.stringify(m.aliases),
        JSON.stringify(m.sensitive_identity),
        m.created_at,
      ],
    );
    return this.mapMember(rows[0]!);
  }

  async updateMember(m: FamilyMemberRow): Promise<FamilyMemberRow> {
    const { rows } = await this.pool.query(
      `UPDATE family_members
       SET full_name = $2, privacy_email = $3, jurisdiction = $4, city = $5, region = $6, aliases = $7::jsonb, sensitive_identity = $8::jsonb
       WHERE id = $1
       RETURNING *`,
      [
        m.id,
        m.full_name,
        m.privacy_email,
        m.jurisdiction,
        m.city,
        m.region,
        JSON.stringify(m.aliases),
        JSON.stringify(m.sensitive_identity),
      ],
    );
    return this.mapMember(rows[0]!);
  }

  async deleteMember(id: string): Promise<void> {
    await this.pool.query(`DELETE FROM family_members WHERE id = $1`, [id]);
  }

  async listBrokers(): Promise<DataBrokerRow[]> {
    const { rows } = await this.pool.query(`SELECT * FROM data_brokers ORDER BY name ASC`);
    return rows.map((r) => this.mapBroker(r));
  }

  async getBrokerById(id: string): Promise<DataBrokerRow | null> {
    const { rows } = await this.pool.query(`SELECT * FROM data_brokers WHERE id = $1`, [id]);
    return rows[0] ? this.mapBroker(rows[0]) : null;
  }

  async findBrokerByNameInsensitive(name: string): Promise<DataBrokerRow | null> {
    const { rows } = await this.pool.query(`SELECT * FROM data_brokers WHERE LOWER(name) = LOWER($1) LIMIT 1`, [name]);
    return rows[0] ? this.mapBroker(rows[0]) : null;
  }

  async upsertBroker(b: DataBrokerRow): Promise<DataBrokerRow> {
    const { rows } = await this.pool.query(
      `INSERT INTO data_brokers (id, name, privacy_email, opt_out_url, search_url_template, category, registries, supports_email_opt_out, typical_difficulty, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         privacy_email = EXCLUDED.privacy_email,
         opt_out_url = EXCLUDED.opt_out_url,
         search_url_template = EXCLUDED.search_url_template,
         category = EXCLUDED.category,
         registries = EXCLUDED.registries,
         supports_email_opt_out = EXCLUDED.supports_email_opt_out,
         typical_difficulty = EXCLUDED.typical_difficulty,
         notes = EXCLUDED.notes
       RETURNING *`,
      [
        b.id,
        b.name,
        b.privacy_email,
        b.opt_out_url,
        b.search_url_template,
        b.category,
        JSON.stringify(b.registries),
        b.supports_email_opt_out,
        b.typical_difficulty,
        b.notes,
      ],
    );
    return this.mapBroker(rows[0]!);
  }

  async deleteBroker(id: string): Promise<void> {
    await this.pool.query(`DELETE FROM data_brokers WHERE id = $1`, [id]);
  }

  async getBrokerSyncConfig(): Promise<BrokerSyncConfigRow> {
    const { rows } = await this.pool.query(`SELECT * FROM broker_sync_config WHERE id = 1`);
    const r = rows[0];
    if (!r) return defaultBrokerSyncConfig();
    return {
      id: 1,
      github_json_url: String(r.github_json_url || ''),
      last_synced_at: isoNullable(r.last_synced_at),
      last_added_count: Number(r.last_added_count || 0),
      last_updated_count: Number(r.last_updated_count || 0),
    };
  }

  async saveBrokerSyncConfig(cfg: BrokerSyncConfigRow): Promise<void> {
    await this.pool.query(
      `INSERT INTO broker_sync_config (id, github_json_url, last_synced_at, last_added_count, last_updated_count)
       VALUES (1,$1,$2,$3,$4)
       ON CONFLICT (id) DO UPDATE SET
         github_json_url = EXCLUDED.github_json_url,
         last_synced_at = EXCLUDED.last_synced_at,
         last_added_count = EXCLUDED.last_added_count,
         last_updated_count = EXCLUDED.last_updated_count`,
      [cfg.github_json_url, cfg.last_synced_at, cfg.last_added_count, cfg.last_updated_count],
    );
  }

  async listRequests(memberId?: string): Promise<RemovalRequestWithLogs[]> {
    const res = memberId
      ? await this.pool.query(`SELECT * FROM removal_requests WHERE member_id = $1 ORDER BY last_activity_at DESC`, [memberId])
      : await this.pool.query(`SELECT * FROM removal_requests ORDER BY last_activity_at DESC`);
    return this.attachLogs(res.rows.map((r) => this.mapRequest(r)));
  }

  async getRequestById(id: string): Promise<RemovalRequestWithLogs | null> {
    const { rows } = await this.pool.query(`SELECT * FROM removal_requests WHERE id = $1`, [id]);
    if (!rows[0]) return null;
    const attached = await this.attachLogs([this.mapRequest(rows[0])]);
    return attached[0] ?? null;
  }

  async getRequestByReferenceId(refId: string): Promise<RemovalRequestWithLogs | null> {
    const { rows } = await this.pool.query(`SELECT * FROM removal_requests WHERE reference_id = $1`, [refId]);
    if (!rows[0]) return null;
    const attached = await this.attachLogs([this.mapRequest(rows[0])]);
    return attached[0] ?? null;
  }

  async getRequestByMemberAndBroker(memberId: string, brokerId: string): Promise<RemovalRequestRow | null> {
    const { rows } = await this.pool.query(
      `SELECT * FROM removal_requests WHERE member_id = $1 AND broker_id = $2 LIMIT 1`,
      [memberId, brokerId],
    );
    return rows[0] ? this.mapRequest(rows[0]) : null;
  }

  async listActiveRequests(): Promise<RemovalRequestWithLogs[]> {
    const { rows } = await this.pool.query(
      `SELECT * FROM removal_requests WHERE status NOT IN ('queued', 'confirmed_removed') ORDER BY last_activity_at DESC`,
    );
    return this.attachLogs(rows.map((r) => this.mapRequest(r)));
  }

  async listQueuedRequests(memberId?: string): Promise<RemovalRequestWithLogs[]> {
    const res = memberId
      ? await this.pool.query(`SELECT * FROM removal_requests WHERE status = 'queued' AND member_id = $1`, [memberId])
      : await this.pool.query(`SELECT * FROM removal_requests WHERE status = 'queued'`);
    return this.attachLogs(res.rows.map((r) => this.mapRequest(r)));
  }

  async listChaseableRequests(memberId?: string): Promise<RemovalRequestWithLogs[]> {
    const res = memberId
      ? await this.pool.query(
          `SELECT * FROM removal_requests WHERE status IN ('sent', 'acknowledged', 'overdue') AND member_id = $1`,
          [memberId],
        )
      : await this.pool.query(`SELECT * FROM removal_requests WHERE status IN ('sent', 'acknowledged', 'overdue')`);
    return this.attachLogs(res.rows.map((r) => this.mapRequest(r)));
  }

  async insertRequest(req: RemovalRequestRow): Promise<void> {
    await this.pool.query(
      `INSERT INTO removal_requests (id, reference_id, member_id, broker_id, status, sent_at, last_activity_at, deadline_at, follow_up_count, broker_ticket_id, last_excuse_type, last_error, last_error_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [
        req.id,
        req.reference_id,
        req.member_id,
        req.broker_id,
        req.status,
        req.sent_at,
        req.last_activity_at,
        req.deadline_at,
        req.follow_up_count,
        req.broker_ticket_id,
        req.last_excuse_type,
        req.last_error,
        req.last_error_at,
      ],
    );
  }

  async updateRequest(req: RemovalRequestRow): Promise<void> {
    await this.pool.query(
      `UPDATE removal_requests
       SET status = $2, sent_at = $3, last_activity_at = $4, deadline_at = $5, follow_up_count = $6,
           broker_ticket_id = $7, last_excuse_type = $8, last_error = $9, last_error_at = $10
       WHERE id = $1`,
      [
        req.id,
        req.status,
        req.sent_at,
        req.last_activity_at,
        req.deadline_at,
        req.follow_up_count,
        req.broker_ticket_id,
        req.last_excuse_type,
        req.last_error,
        req.last_error_at,
      ],
    );
  }

  async insertLog(log: CorrespondenceLogRow): Promise<void> {
    await this.pool.query(
      `INSERT INTO correspondence_logs (id, request_id, direction, timestamp, subject, body, excuse_type, message_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [log.id, log.request_id, log.direction, log.timestamp, log.subject, log.body, log.excuse_type, log.message_id],
    );
  }

  async listScans(memberId?: string, limit = 25): Promise<BrokerScanRow[]> {
    const res = memberId
      ? await this.pool.query(
          `SELECT * FROM broker_scans WHERE member_id = $1 ORDER BY completed_at DESC LIMIT $2`,
          [memberId, limit],
        )
      : await this.pool.query(`SELECT * FROM broker_scans ORDER BY completed_at DESC LIMIT $1`, [limit]);
    return res.rows.map((r) => ({
      id: String(r.id),
      member_id: String(r.member_id),
      member_name: String(r.member_name),
      started_at: iso(r.started_at),
      completed_at: iso(r.completed_at),
      total_checked: Number(r.total_checked || 0),
      found_count: Number(r.found_count || 0),
      manual_check_count: Number(r.manual_check_count || 0),
      private_broker_count: Number(r.private_broker_count || 0),
      not_found_count: Number(r.not_found_count || 0),
      error_count: Number(r.error_count || 0),
      results: Array.isArray(r.results) ? r.results : [],
    }));
  }

  async replaceMemberScans(memberId: string, s: BrokerScanRow): Promise<void> {
    await this.pool.query(`DELETE FROM broker_scans WHERE member_id = $1`, [memberId]);
    await this.pool.query(
      `INSERT INTO broker_scans (id, member_id, member_name, started_at, completed_at, total_checked, found_count, manual_check_count, private_broker_count, not_found_count, error_count, results)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb)`,
      [
        s.id,
        s.member_id,
        s.member_name,
        s.started_at,
        s.completed_at,
        s.total_checked,
        s.found_count,
        s.manual_check_count,
        s.private_broker_count,
        s.not_found_count,
        s.error_count,
        JSON.stringify(s.results),
      ],
    );
  }

  async listBreachScans(memberId: string): Promise<BreachScanRow[]> {
    const { rows } = await this.pool.query(
      `SELECT * FROM breach_scans WHERE member_id = $1 ORDER BY checked_at DESC`,
      [memberId],
    );
    return rows.map((r) => ({
      id: String(r.id),
      member_id: String(r.member_id),
      query: String(r.query),
      query_type: String(r.query_type || 'email'),
      checked_at: iso(r.checked_at),
      breach_count: Number(r.breach_count || 0),
      paste_count: Number(r.paste_count || 0),
      stealer_count: Number(r.stealer_count || 0),
      risk_label: String(r.risk_label || 'Clean'),
      risk_score: Number(r.risk_score || 0),
      exposed_data_classes: Array.isArray(r.exposed_data_classes) ? r.exposed_data_classes : [],
      sources_checked: Array.isArray(r.sources_checked) ? r.sources_checked : [],
      breaches: Array.isArray(r.breaches) ? r.breaches : [],
    }));
  }

  async getBreachScan(memberId: string, query: string): Promise<BreachScanRow | null> {
    const { rows } = await this.pool.query(
      `SELECT * FROM breach_scans WHERE member_id = $1 AND query = $2 LIMIT 1`,
      [memberId, query],
    );
    const r = rows[0];
    if (!r) return null;
    return {
      id: String(r.id),
      member_id: String(r.member_id),
      query: String(r.query),
      query_type: String(r.query_type || 'email'),
      checked_at: iso(r.checked_at),
      breach_count: Number(r.breach_count || 0),
      paste_count: Number(r.paste_count || 0),
      stealer_count: Number(r.stealer_count || 0),
      risk_label: String(r.risk_label || 'Clean'),
      risk_score: Number(r.risk_score || 0),
      exposed_data_classes: Array.isArray(r.exposed_data_classes) ? r.exposed_data_classes : [],
      sources_checked: Array.isArray(r.sources_checked) ? r.sources_checked : [],
      breaches: Array.isArray(r.breaches) ? r.breaches : [],
    };
  }

  async upsertBreachScan(s: BreachScanRow): Promise<void> {
    await this.pool.query(
      `INSERT INTO breach_scans (id, member_id, query, query_type, checked_at, breach_count, paste_count, stealer_count, risk_label, risk_score, exposed_data_classes, sources_checked, breaches)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13::jsonb)
       ON CONFLICT (member_id, query) DO UPDATE SET
         query_type = EXCLUDED.query_type,
         checked_at = EXCLUDED.checked_at,
         breach_count = EXCLUDED.breach_count,
         paste_count = EXCLUDED.paste_count,
         stealer_count = EXCLUDED.stealer_count,
         risk_label = EXCLUDED.risk_label,
         risk_score = EXCLUDED.risk_score,
         exposed_data_classes = EXCLUDED.exposed_data_classes,
         sources_checked = EXCLUDED.sources_checked,
         breaches = EXCLUDED.breaches`,
      [
        s.id,
        s.member_id,
        s.query,
        s.query_type,
        s.checked_at,
        s.breach_count,
        s.paste_count,
        s.stealer_count,
        s.risk_label,
        s.risk_score,
        JSON.stringify(s.exposed_data_classes),
        JSON.stringify(s.sources_checked),
        JSON.stringify(s.breaches),
      ],
    );
  }

  async listResolvedBreaches(memberId: string): Promise<ResolvedBreachRow[]> {
    const { rows } = await this.pool.query(`SELECT * FROM resolved_breaches WHERE member_id = $1`, [memberId]);
    return rows.map((r) => ({
      id: String(r.id),
      member_id: String(r.member_id),
      query_key: String(r.query_key),
      breach_name: String(r.breach_name),
      resolved_at: iso(r.resolved_at),
    }));
  }

  async setBreachResolved(memberId: string, queryKey: string, breachName: string, resolved: boolean, newId: string): Promise<void> {
    if (resolved) {
      await this.pool.query(
        `INSERT INTO resolved_breaches (id, member_id, query_key, breach_name) VALUES ($1,$2,$3,$4) ON CONFLICT (member_id, query_key, breach_name) DO NOTHING`,
        [newId, memberId, queryKey, breachName],
      );
    } else {
      await this.pool.query(
        `DELETE FROM resolved_breaches WHERE member_id = $1 AND query_key = $2 AND breach_name = $3`,
        [memberId, queryKey, breachName],
      );
    }
  }

  async listCompletedProtectionSteps(memberId: string): Promise<CompletedProtectionStepRow[]> {
    const { rows } = await this.pool.query(`SELECT * FROM completed_protection_steps WHERE member_id = $1`, [memberId]);
    return rows.map((r) => ({
      id: String(r.id),
      member_id: String(r.member_id),
      step_id: String(r.step_id),
      completed_at: iso(r.completed_at),
    }));
  }

  async setProtectionStepCompleted(memberId: string, stepId: string, completed: boolean, newId: string): Promise<void> {
    if (completed) {
      await this.pool.query(
        `INSERT INTO completed_protection_steps (id, member_id, step_id) VALUES ($1,$2,$3) ON CONFLICT (member_id, step_id) DO NOTHING`,
        [newId, memberId, stepId],
      );
    } else {
      await this.pool.query(
        `DELETE FROM completed_protection_steps WHERE member_id = $1 AND step_id = $2`,
        [memberId, stepId],
      );
    }
  }

  async getEmailSettings(): Promise<EmailSettingsRow> {
    const { rows } = await this.pool.query(`SELECT * FROM email_settings WHERE id = 1`);
    const r = rows[0];
    if (!r) return defaultEmailSettings();
    return {
      id: 1,
      mode: r.mode as EmailSettingsRow['mode'],
      provider_key: String(r.provider_key || 'gmail'),
      smtp_host: String(r.smtp_host || 'smtp.gmail.com'),
      smtp_port: Number(r.smtp_port || 587),
      smtp_security: r.smtp_security as EmailSettingsRow['smtp_security'],
      smtp_username: String(r.smtp_username || ''),
      smtp_password_encrypted: r.smtp_password_encrypted ? String(r.smtp_password_encrypted) : null,
      imap_host: String(r.imap_host || 'imap.gmail.com'),
      imap_port: Number(r.imap_port || 993),
      imap_security: r.imap_security as EmailSettingsRow['imap_security'],
      imap_folder: String(r.imap_folder || 'INBOX'),
      imap_poll_minutes: Number(r.imap_poll_minutes || 15),
      imap_use_body_peek: Boolean(r.imap_use_body_peek),
      batch_delay_seconds: Number(r.batch_delay_seconds || 20),
      daily_send_limit: Number(r.daily_send_limit || 35),
      container_domain: String(r.container_domain || ''),
      container_hostname: String(r.container_hostname || ''),
      container_dkim_selector: String(r.container_dkim_selector || 'bs2026'),
      container_enable_spf_dkim: Boolean(r.container_enable_spf_dkim),
      container_enable_imap: Boolean(r.container_enable_imap),
      last_verified_at: isoNullable(r.last_verified_at),
    };
  }

  async saveEmailSettings(s: EmailSettingsRow): Promise<EmailSettingsRow> {
    await this.pool.query(
      `INSERT INTO email_settings (
        id, mode, provider_key, smtp_host, smtp_port, smtp_security, smtp_username, smtp_password_encrypted,
        imap_host, imap_port, imap_security, imap_folder, imap_poll_minutes, imap_use_body_peek,
        batch_delay_seconds, daily_send_limit, container_domain, container_hostname, container_dkim_selector,
        container_enable_spf_dkim, container_enable_imap, last_verified_at
      ) VALUES (1,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
      ON CONFLICT (id) DO UPDATE SET
        mode = EXCLUDED.mode,
        provider_key = EXCLUDED.provider_key,
        smtp_host = EXCLUDED.smtp_host,
        smtp_port = EXCLUDED.smtp_port,
        smtp_security = EXCLUDED.smtp_security,
        smtp_username = EXCLUDED.smtp_username,
        smtp_password_encrypted = EXCLUDED.smtp_password_encrypted,
        imap_host = EXCLUDED.imap_host,
        imap_port = EXCLUDED.imap_port,
        imap_security = EXCLUDED.imap_security,
        imap_folder = EXCLUDED.imap_folder,
        imap_poll_minutes = EXCLUDED.imap_poll_minutes,
        imap_use_body_peek = EXCLUDED.imap_use_body_peek,
        batch_delay_seconds = EXCLUDED.batch_delay_seconds,
        daily_send_limit = EXCLUDED.daily_send_limit,
        container_domain = EXCLUDED.container_domain,
        container_hostname = EXCLUDED.container_hostname,
        container_dkim_selector = EXCLUDED.container_dkim_selector,
        container_enable_spf_dkim = EXCLUDED.container_enable_spf_dkim,
        container_enable_imap = EXCLUDED.container_enable_imap,
        last_verified_at = EXCLUDED.last_verified_at`,
      [
        s.mode,
        s.provider_key,
        s.smtp_host,
        s.smtp_port,
        s.smtp_security,
        s.smtp_username,
        s.smtp_password_encrypted,
        s.imap_host,
        s.imap_port,
        s.imap_security,
        s.imap_folder,
        s.imap_poll_minutes,
        s.imap_use_body_peek,
        s.batch_delay_seconds,
        s.daily_send_limit,
        s.container_domain,
        s.container_hostname,
        s.container_dkim_selector,
        s.container_enable_spf_dkim,
        s.container_enable_imap,
        s.last_verified_at,
      ],
    );
    return this.getEmailSettings();
  }

  async saveRefreshToken(row: RefreshTokenRow): Promise<void> {
    await this.pool.query(
      `INSERT INTO refresh_tokens (token_hash, member_id, expires_at, created_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (token_hash) DO UPDATE SET member_id = EXCLUDED.member_id, expires_at = EXCLUDED.expires_at`,
      [row.token_hash, row.member_id, row.expires_at, row.created_at],
    );
  }

  async getRefreshToken(tokenHash: string): Promise<RefreshTokenRow | null> {
    const { rows } = await this.pool.query(
      `SELECT token_hash, member_id, expires_at, created_at FROM refresh_tokens WHERE token_hash = $1 LIMIT 1`,
      [tokenHash],
    );
    const r = rows[0];
    if (!r) return null;
    return {
      token_hash: String(r.token_hash),
      member_id: String(r.member_id),
      expires_at: iso(r.expires_at),
      created_at: iso(r.created_at),
    };
  }

  async deleteRefreshToken(tokenHash: string): Promise<void> {
    await this.pool.query(`DELETE FROM refresh_tokens WHERE token_hash = $1`, [tokenHash]);
  }

  async deleteMemberRefreshTokens(memberId: string): Promise<void> {
    await this.pool.query(`DELETE FROM refresh_tokens WHERE member_id = $1`, [memberId]);
  }

  async purgeExpiredRefreshTokens(): Promise<void> {
    await this.pool.query(`DELETE FROM refresh_tokens WHERE expires_at <= NOW()`);
  }
}

// --- Local JSON File Store (for zero-config AI Studio preview & tests when DATABASE_URL is unset) ---

interface LocalDbSnapshot {
  members: FamilyMemberRow[];
  brokers: DataBrokerRow[];
  brokerSyncConfig: BrokerSyncConfigRow;
  scans: BrokerScanRow[];
  breachScans: BreachScanRow[];
  resolvedBreaches: ResolvedBreachRow[];
  protectionSteps: CompletedProtectionStepRow[];
  requests: RemovalRequestRow[];
  logs: CorrespondenceLogRow[];
  emailSettings: EmailSettingsRow;
  refreshTokens: RefreshTokenRow[];
}

export class LocalJsonRepository implements Repository {
  kind: 'local-json' = 'local-json';
  private data: LocalDbSnapshot;
  private filePath: string | null;

  constructor(filePath: string | null = null) {
    this.filePath = filePath;
    this.data = {
      members: [],
      brokers: [],
      brokerSyncConfig: defaultBrokerSyncConfig(),
      scans: [],
      breachScans: [],
      resolvedBreaches: [],
      protectionSteps: [],
      requests: [],
      logs: [],
      emailSettings: defaultEmailSettings(),
      refreshTokens: [],
    };
  }

  private persist(): void {
    if (!this.filePath) return;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf8');
  }

  async init(): Promise<void> {
    if (this.filePath && fs.existsSync(this.filePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<LocalDbSnapshot>;
        this.data = { ...this.data, ...parsed };
      } catch {
        // start fresh on corrupt local preview snapshot
      }
    }
    const existingIds = new Set(this.data.brokers.map((b) => b.id));
    let changed = false;
    for (const item of loadDefaultBrokers()) {
      if (!existingIds.has(item.id)) {
        this.data.brokers.push(item);
        changed = true;
      }
    }
    if (changed || (this.filePath && !fs.existsSync(this.filePath))) {
      this.persist();
    }
  }

  async close(): Promise<void> {
    this.persist();
  }

  private attachLogs(rows: RemovalRequestRow[]): RemovalRequestWithLogs[] {
    return rows.map((r) => ({
      ...r,
      correspondence: this.data.logs
        .filter((l) => l.request_id === r.id)
        .sort((a, b) => a.timestamp.localeCompare(b.timestamp)),
    }));
  }

  async countMembers(): Promise<number> {
    return this.data.members.length;
  }

  async countAdmins(): Promise<number> {
    return this.data.members.filter((m) => m.role === 'admin').length;
  }

  async getMemberById(id: string): Promise<FamilyMemberRow | null> {
    return this.data.members.find((m) => m.id === id) ?? null;
  }

  async getMemberByEmail(email: string): Promise<FamilyMemberRow | null> {
    const low = email.toLowerCase();
    return this.data.members.find((m) => m.privacy_email === low) ?? null;
  }

  async listMembers(): Promise<FamilyMemberRow[]> {
    return [...this.data.members].sort((a, b) => a.created_at.localeCompare(b.created_at));
  }

  async insertMember(member: FamilyMemberRow): Promise<FamilyMemberRow> {
    this.data.members.push({ ...member });
    this.persist();
    return member;
  }

  async updateMember(member: FamilyMemberRow): Promise<FamilyMemberRow> {
    const idx = this.data.members.findIndex((m) => m.id === member.id);
    if (idx >= 0) this.data.members[idx] = { ...member };
    this.persist();
    return member;
  }

  async deleteMember(id: string): Promise<void> {
    this.data.members = this.data.members.filter((m) => m.id !== id);
    const removedReqIds = new Set(this.data.requests.filter((r) => r.member_id === id).map((r) => r.id));
    this.data.requests = this.data.requests.filter((r) => r.member_id !== id);
    this.data.logs = this.data.logs.filter((l) => !removedReqIds.has(l.request_id));
    this.data.scans = this.data.scans.filter((s) => s.member_id !== id);
    this.data.breachScans = this.data.breachScans.filter((s) => s.member_id !== id);
    this.data.resolvedBreaches = this.data.resolvedBreaches.filter((s) => s.member_id !== id);
    this.data.protectionSteps = this.data.protectionSteps.filter((s) => s.member_id !== id);
    this.persist();
  }

  async listBrokers(): Promise<DataBrokerRow[]> {
    return [...this.data.brokers].sort((a, b) => a.name.localeCompare(b.name));
  }

  async getBrokerById(id: string): Promise<DataBrokerRow | null> {
    return this.data.brokers.find((b) => b.id === id) ?? null;
  }

  async findBrokerByNameInsensitive(name: string): Promise<DataBrokerRow | null> {
    const low = name.toLowerCase();
    return this.data.brokers.find((b) => b.name.toLowerCase() === low) ?? null;
  }

  async upsertBroker(broker: DataBrokerRow): Promise<DataBrokerRow> {
    const idx = this.data.brokers.findIndex((b) => b.id === broker.id);
    if (idx >= 0) this.data.brokers[idx] = { ...broker };
    else this.data.brokers.push({ ...broker });
    this.persist();
    return broker;
  }

  async deleteBroker(id: string): Promise<void> {
    this.data.brokers = this.data.brokers.filter((b) => b.id !== id);
    const removedReqIds = new Set(this.data.requests.filter((r) => r.broker_id === id).map((r) => r.id));
    this.data.requests = this.data.requests.filter((r) => r.broker_id !== id);
    this.data.logs = this.data.logs.filter((l) => !removedReqIds.has(l.request_id));
    this.persist();
  }

  async getBrokerSyncConfig(): Promise<BrokerSyncConfigRow> {
    return { ...this.data.brokerSyncConfig };
  }

  async saveBrokerSyncConfig(cfg: BrokerSyncConfigRow): Promise<void> {
    this.data.brokerSyncConfig = { ...cfg };
    this.persist();
  }

  async listRequests(memberId?: string): Promise<RemovalRequestWithLogs[]> {
    const filtered = memberId ? this.data.requests.filter((r) => r.member_id === memberId) : [...this.data.requests];
    filtered.sort((a, b) => b.last_activity_at.localeCompare(a.last_activity_at));
    return this.attachLogs(filtered);
  }

  async getRequestById(id: string): Promise<RemovalRequestWithLogs | null> {
    const r = this.data.requests.find((x) => x.id === id);
    return r ? this.attachLogs([r])[0]! : null;
  }

  async getRequestByReferenceId(refId: string): Promise<RemovalRequestWithLogs | null> {
    const r = this.data.requests.find((x) => x.reference_id === refId);
    return r ? this.attachLogs([r])[0]! : null;
  }

  async getRequestByMemberAndBroker(memberId: string, brokerId: string): Promise<RemovalRequestRow | null> {
    return this.data.requests.find((x) => x.member_id === memberId && x.broker_id === brokerId) ?? null;
  }

  async listActiveRequests(): Promise<RemovalRequestWithLogs[]> {
    const filtered = this.data.requests
      .filter((r) => r.status !== 'queued' && r.status !== 'confirmed_removed')
      .sort((a, b) => b.last_activity_at.localeCompare(a.last_activity_at));
    return this.attachLogs(filtered);
  }

  async listQueuedRequests(memberId?: string): Promise<RemovalRequestWithLogs[]> {
    const filtered = this.data.requests.filter(
      (r) => r.status === 'queued' && (!memberId || r.member_id === memberId),
    );
    return this.attachLogs(filtered);
  }

  async listChaseableRequests(memberId?: string): Promise<RemovalRequestWithLogs[]> {
    const allowed = new Set(['sent', 'acknowledged', 'overdue']);
    const filtered = this.data.requests.filter(
      (r) => allowed.has(r.status) && (!memberId || r.member_id === memberId),
    );
    return this.attachLogs(filtered);
  }

  async insertRequest(req: RemovalRequestRow): Promise<void> {
    this.data.requests.push({ ...req });
    this.persist();
  }

  async updateRequest(req: RemovalRequestRow): Promise<void> {
    const idx = this.data.requests.findIndex((r) => r.id === req.id);
    if (idx >= 0) this.data.requests[idx] = { ...req };
    this.persist();
  }

  async insertLog(log: CorrespondenceLogRow): Promise<void> {
    this.data.logs.push({ ...log });
    this.persist();
  }

  async listScans(memberId?: string, limit = 25): Promise<BrokerScanRow[]> {
    const filtered = memberId ? this.data.scans.filter((s) => s.member_id === memberId) : [...this.data.scans];
    filtered.sort((a, b) => b.completed_at.localeCompare(a.completed_at));
    return filtered.slice(0, limit);
  }

  async replaceMemberScans(memberId: string, scan: BrokerScanRow): Promise<void> {
    this.data.scans = this.data.scans.filter((s) => s.member_id !== memberId);
    this.data.scans.push({ ...scan });
    this.persist();
  }

  async listBreachScans(memberId: string): Promise<BreachScanRow[]> {
    return this.data.breachScans
      .filter((s) => s.member_id === memberId)
      .sort((a, b) => b.checked_at.localeCompare(a.checked_at));
  }

  async getBreachScan(memberId: string, query: string): Promise<BreachScanRow | null> {
    return this.data.breachScans.find((s) => s.member_id === memberId && s.query === query) ?? null;
  }

  async upsertBreachScan(scan: BreachScanRow): Promise<void> {
    const idx = this.data.breachScans.findIndex((s) => s.member_id === scan.member_id && s.query === scan.query);
    if (idx >= 0) this.data.breachScans[idx] = { ...scan };
    else this.data.breachScans.push({ ...scan });
    this.persist();
  }

  async listResolvedBreaches(memberId: string): Promise<ResolvedBreachRow[]> {
    return this.data.resolvedBreaches.filter((r) => r.member_id === memberId);
  }

  async setBreachResolved(memberId: string, queryKey: string, breachName: string, resolved: boolean, newId: string): Promise<void> {
    const exists = this.data.resolvedBreaches.find(
      (r) => r.member_id === memberId && r.query_key === queryKey && r.breach_name === breachName,
    );
    if (resolved && !exists) {
      this.data.resolvedBreaches.push({
        id: newId,
        member_id: memberId,
        query_key: queryKey,
        breach_name: breachName,
        resolved_at: new Date().toISOString(),
      });
      this.persist();
    } else if (!resolved && exists) {
      this.data.resolvedBreaches = this.data.resolvedBreaches.filter((r) => r.id !== exists.id);
      this.persist();
    }
  }

  async listCompletedProtectionSteps(memberId: string): Promise<CompletedProtectionStepRow[]> {
    return this.data.protectionSteps.filter((s) => s.member_id === memberId);
  }

  async setProtectionStepCompleted(memberId: string, stepId: string, completed: boolean, newId: string): Promise<void> {
    const exists = this.data.protectionSteps.find((s) => s.member_id === memberId && s.step_id === stepId);
    if (completed && !exists) {
      this.data.protectionSteps.push({
        id: newId,
        member_id: memberId,
        step_id: stepId,
        completed_at: new Date().toISOString(),
      });
      this.persist();
    } else if (!completed && exists) {
      this.data.protectionSteps = this.data.protectionSteps.filter((s) => s.id !== exists.id);
      this.persist();
    }
  }

  async getEmailSettings(): Promise<EmailSettingsRow> {
    return { ...this.data.emailSettings };
  }

  async saveEmailSettings(settings: EmailSettingsRow): Promise<EmailSettingsRow> {
    this.data.emailSettings = { ...settings };
    this.persist();
    return { ...this.data.emailSettings };
  }

  async saveRefreshToken(row: RefreshTokenRow): Promise<void> {
    const list = this.data.refreshTokens ?? (this.data.refreshTokens = []);
    const idx = list.findIndex((t) => t.token_hash === row.token_hash);
    if (idx >= 0) list[idx] = { ...row };
    else list.push({ ...row });
    this.persist();
  }

  async getRefreshToken(tokenHash: string): Promise<RefreshTokenRow | null> {
    const list = this.data.refreshTokens ?? [];
    return list.find((t) => t.token_hash === tokenHash) ?? null;
  }

  async deleteRefreshToken(tokenHash: string): Promise<void> {
    const list = this.data.refreshTokens ?? [];
    const next = list.filter((t) => t.token_hash !== tokenHash);
    if (next.length !== list.length) {
      this.data.refreshTokens = next;
      this.persist();
    }
  }

  async deleteMemberRefreshTokens(memberId: string): Promise<void> {
    const list = this.data.refreshTokens ?? [];
    const next = list.filter((t) => t.member_id !== memberId);
    if (next.length !== list.length) {
      this.data.refreshTokens = next;
      this.persist();
    }
  }

  async purgeExpiredRefreshTokens(): Promise<void> {
    const nowIso = new Date().toISOString();
    const list = this.data.refreshTokens ?? [];
    const next = list.filter((t) => t.expires_at > nowIso);
    if (next.length !== list.length) {
      this.data.refreshTokens = next;
      this.persist();
    }
  }
}

export function createRepository(): Repository {
  const dbUrl = (process.env.DATABASE_URL || '').trim();
  if (dbUrl) {
    return new PostgresRepository(dbUrl);
  }
  const dataFile = (process.env.LOCAL_DATA_FILE || path.resolve(process.cwd(), 'data', 'brokershield-preview.json')).trim();
  return new LocalJsonRepository(dataFile);
}
