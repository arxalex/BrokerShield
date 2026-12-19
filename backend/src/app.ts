import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { z } from 'zod';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_COOKIE_NAME,
  REFRESH_TOKEN_TTL_MS,
  createInMemorySessionStore,
  createRefreshTokenValue,
  extractBearerToken,
  hashPassword,
  hashRefreshToken,
  parseCookieValue,
  resolveJwtSecret,
  serializeMember,
  signAccessJwt,
  verifyAccessJwt,
  verifyPassword,
  type SessionStore,
} from './auth.js';
import {
  SENSITIVE_DATA_CATEGORIES,
  buildChaseLetter,
  buildDeletionLetter,
  buildProtectionPlan,
  classifyBrokerReply,
  classifyExposedDataCategories,
  computeDeadline,
  createMaskedToken,
  detectBreachQueryType,
  generateReferenceId,
  mergeBreachScanRuns,
  normalizeIdentifierForLeakSearch,
  parseHibpCatalogResponse,
  parseHudsonRockResponse,
  parseLeakCheckResponse,
  parseXonCatalogResponse,
  parseXposedOrNotResponse,
  sanitizeSensitiveIdentity,
  scanBrokerLive,
} from './broker-engine.js';
import type { Repository } from './db.js';
import { encryptSecret, pollImapReplies, sendBrokerEmail, verifySmtpConnection } from './mail-service.js';
import type {
  BreachScanRow,
  BreachScanRun,
  CatalogEntry,
  DataBrokerRow,
  EmailSettingsRow,
  FamilyMemberRow,
  ImapListenerStatus,
  RemovalRequestRow,
  SensitiveIdentityStored,
} from './types.js';

const ALLOWED_GITHUB_HOSTS = new Set([
  'raw.githubusercontent.com',
  'gist.githubusercontent.com',
  'api.github.com',
]);

const VALID_CATEGORIES = new Set([
  'People Search',
  'Consumer Marketing',
  'Identity Graph',
  'B2B Intelligence',
  'Risk & Background',
]);

const GENERIC_MAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'yahoo.com',
  'icloud.com',
  'me.com',
  'proton.me',
  'protonmail.com',
  'fastmail.com',
  'zoho.com',
  'aol.com',
]);

const JURISDICTION_REGEX = /^(US-CA|EU|UK|US-TX|US-OR|US-VA|CA|BR)$/;

const OnboardingSchema = z.object({
  fullName: z.string().trim().min(2).max(160),
  privacyEmail: z.string().trim().email().max(255),
  password: z.string().min(8).max(128),
  jurisdiction: z.string().regex(JURISDICTION_REGEX).default('US-CA'),
  city: z.string().max(120).default(''),
  region: z.string().max(120).default(''),
  aliases: z.array(z.string()).default([]),
});

const LoginSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(128),
});

const MemberCreateSchema = z.object({
  fullName: z.string().trim().min(2).max(160),
  relationship: z.string().max(64).default('Family'),
  privacyEmail: z.string().trim().email().max(255),
  password: z.string().min(8).max(128),
  role: z.enum(['admin', 'member']).default('member'),
  jurisdiction: z.string().regex(JURISDICTION_REGEX).default('US-CA'),
  city: z.string().max(120).default(''),
  region: z.string().max(120).default(''),
  aliases: z.array(z.string()).default([]),
});

const ScanSchema = z.object({
  memberId: z.string().max(64).optional().nullable(),
});

const QueueBrokersSchema = z.object({
  memberId: z.string().min(1).max(64),
  brokerIds: z.array(z.string().min(1).max(64)).min(1),
});

const RebuttalSchema = z.object({
  subject: z.string().max(400).default(''),
  body: z.string().min(10).max(12000),
});

const ReplyClassifySchema = z.object({
  requestId: z.string().min(1).max(64),
  replyText: z.string().min(5).max(12000),
  applyUpdate: z.boolean().default(false),
});

const BrokerSyncSchema = z.object({
  githubJsonUrl: z.string().max(1000).default(''),
});

const BrokerCreateSchema = z.object({
  name: z.string().trim().min(2).max(160),
  privacyEmail: z.string().trim().email().max(255),
  optOutUrl: z.string().trim().min(8).max(1000),
  searchUrlTemplate: z.string().max(1000).optional().nullable(),
  category: z.string().default('People Search'),
});

const EmailSettingsSchema = z.object({
  mode: z.enum(['provider', 'host_server', 'container_mailserver']),
  providerKey: z.string().max(32).default('gmail'),
  smtpHost: z.string().trim().min(1).max(255),
  smtpPort: z.number().int().min(1).max(65535),
  smtpSecurity: z.enum(['STARTTLS', 'SSL_TLS', 'NONE']),
  smtpUsername: z.string().max(255).default(''),
  smtpPassword: z.string().max(512).optional().nullable(),
  imapHost: z.string().trim().min(1).max(255),
  imapPort: z.number().int().min(1).max(65535),
  imapSecurity: z.enum(['SSL_TLS', 'STARTTLS', 'NONE']),
  imapFolder: z.string().max(120).default('INBOX'),
  imapPollMinutes: z.number().int().min(5).max(1440),
  imapUseBodyPeek: z.boolean().default(true),
  batchDelaySeconds: z.number().int().min(2).max(600),
  dailySendLimit: z.number().int().min(1).max(500),
  containerDomain: z.string().max(255).default(''),
  containerHostname: z.string().max(255).default(''),
  containerDkimSelector: z.string().max(32).default('bs2026'),
  containerEnableSpfDkim: z.boolean().default(true),
  containerEnableImap: z.boolean().default(true),
});

const ProfileUpdateSchema = z.object({
  fullName: z.string().trim().min(2).max(160),
  privacyEmail: z.string().trim().email().max(255),
  jurisdiction: z.string().regex(JURISDICTION_REGEX).default('US-CA'),
  city: z.string().max(120).default(''),
  region: z.string().max(120).default(''),
  aliases: z.array(z.string()).default([]),
  dateOfBirth: z.string().max(32).default(''),
  streetAddress: z.string().max(200).default(''),
  postalCode: z.string().max(32).default(''),
  phones: z.array(z.string()).default([]),
  ips: z.array(z.string()).default([]),
  ssnInput: z.string().max(32).optional().nullable(),
  passportInput: z.string().max(40).optional().nullable(),
  govIdInput: z.string().max(40).optional().nullable(),
  clearSsn: z.boolean().default(false),
  clearPassport: z.boolean().default(false),
  clearGovId: z.boolean().default(false),
});

const BreachCheckSchema = z.object({
  query: z.string().trim().min(2).max(255),
  queryType: z.enum(['auto', 'email', 'name', 'alias', 'phone', 'ip']).default('auto'),
});

const TrackCatalogSchema = z.object({
  name: z.string().trim().min(1).max(200),
  title: z.string().max(200).default(''),
  domain: z.string().max(200).default(''),
  breachDate: z.string().max(32).default(''),
  breachYear: z.string().max(16).default('Unknown'),
  pwnCount: z.number().int().min(0).default(0),
  description: z.string().max(600).default(''),
  dataClasses: z.array(z.string()).default([]),
});

const ProtectionStepSchema = z.object({
  stepId: z.string().min(2).max(64),
  completed: z.boolean(),
});

const ResolveBreachSchema = z.object({
  queryKey: z.string().min(1).max(255),
  breachName: z.string().min(1).max(255),
  resolved: z.boolean(),
});

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function shortId(prefix: string, len = 8): string {
  return `${prefix}-${crypto.randomBytes(Math.ceil(len / 2)).toString('hex').slice(0, len)}`;
}

function emailDomain(addr: string): string {
  const idx = addr.lastIndexOf('@');
  return idx >= 0 ? addr.slice(idx + 1).trim().toLowerCase() : '';
}

function serializeEmailSettings(s: EmailSettingsRow) {
  return {
    mode: s.mode,
    providerKey: s.provider_key,
    smtpHost: s.smtp_host,
    smtpPort: s.smtp_port,
    smtpSecurity: s.smtp_security,
    smtpUsername: s.smtp_username,
    hasPassword: Boolean(s.smtp_password_encrypted),
    imapHost: s.imap_host,
    imapPort: s.imap_port,
    imapSecurity: s.imap_security,
    imapFolder: s.imap_folder,
    imapPollMinutes: s.imap_poll_minutes,
    imapUseBodyPeek: s.imap_use_body_peek,
    batchDelaySeconds: s.batch_delay_seconds,
    dailySendLimit: s.daily_send_limit,
    containerDomain: s.container_domain,
    containerHostname: s.container_hostname,
    containerDkimSelector: s.container_dkim_selector,
    containerEnableSpfDkim: s.container_enable_spf_dkim,
    containerEnableImap: s.container_enable_imap,
    lastVerifiedAt: s.last_verified_at,
  };
}

function serializeBroker(b: DataBrokerRow) {
  return {
    id: b.id,
    name: b.name,
    privacyEmail: b.privacy_email,
    optOutUrl: b.opt_out_url,
    searchUrlTemplate: b.search_url_template,
    category: b.category,
    registries: b.registries,
    supportsEmailOptOut: b.supports_email_opt_out,
    typicalDifficulty: b.typical_difficulty,
    notes: b.notes,
  };
}

function serializeBreachScan(rec: BreachScanRow) {
  return {
    id: rec.id,
    memberId: rec.member_id,
    query: rec.query,
    queryType: rec.query_type,
    email: rec.query,
    checkedAt: rec.checked_at,
    breachCount: rec.breach_count,
    pasteCount: rec.paste_count,
    stealerCount: rec.stealer_count,
    riskLabel: rec.risk_label,
    riskScore: rec.risk_score,
    exposedDataClasses: rec.exposed_data_classes || [],
    sourcesChecked: rec.sources_checked || [],
    breaches: rec.breaches || [],
  };
}

async function fetchJsonUrl(url: string, timeoutMs = 8000): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'BrokerShield-HomeLab/1.0 (privacy self-audit)',
      },
    });
    if (!resp.ok) return null;
    const text = await resp.text();
    if (text.length > 4 * 1024 * 1024) return null;
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export interface CreateAppOptions {
  repo: Repository;
  sessions?: SessionStore;
  jwtSecret?: string;
  staticDir?: string | null;
  allowedOrigins?: string[];
  fetchJson?: (url: string, timeoutMs?: number) => Promise<unknown | null>;
}

export interface AppBundle {
  app: Hono;
  ingestImapReplies: (force?: boolean) => Promise<{ checkedMessages: number; matchedCount: number }>;
  imapStatus: ImapListenerStatus;
  onPollMinutesChanged?: (minutes: number) => void;
}

export function createApp(options: CreateAppOptions): AppBundle {
  const { repo } = options;
  const sessions = options.sessions ?? createInMemorySessionStore();
  const jwtSecret = resolveJwtSecret(options.jwtSecret);
  const fetchJson = options.fetchJson ?? fetchJsonUrl;
  const allowedOrigins = (
    options.allowedOrigins ??
    (process.env.CORS_ORIGINS || 'http://localhost:8080,http://localhost:3000,http://localhost:4200')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );

  const imapStatus: ImapListenerStatus = {
    enabled: false,
    pollMinutes: 15,
    lastCheckedAt: null,
    lastMatchedCount: 0,
    lastError: null,
  };

  const catalogCache: { fetchedAt: number; source: string; entries: CatalogEntry[] } = {
    fetchedAt: 0,
    source: '',
    entries: [],
  };
  const CATALOG_TTL_MS = 6 * 60 * 60 * 1000;

  let pollMinutesHook: ((minutes: number) => void) | undefined;

  async function parseBody<T extends z.ZodTypeAny>(c: { req: { json: () => Promise<unknown> } }, schema: T): Promise<{ ok: true; data: z.infer<T> } | { ok: false; error: string }> {
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return { ok: false, error: 'Invalid JSON request body.' };
    }
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      return { ok: false, error: first ? `${first.path.join('.') || 'body'}: ${first.message}` : 'Invalid request payload.' };
    }
    return { ok: true, data: parsed.data };
  }

  async function getOptionalUser(authHeader: string | undefined): Promise<FamilyMemberRow | null> {
    const token = extractBearerToken(authHeader);
    if (!token) return null;
    const jwtPayload = verifyAccessJwt(token, jwtSecret);
    const userId = jwtPayload?.sub ?? sessions.getUserId(token);
    if (!userId) return null;
    const user = await repo.getMemberById(userId);
    if (!user) {
      if (!jwtPayload) sessions.revoke(token);
      return null;
    }
    return user;
  }

  function isHttpsRequest(req: { header: (name: string) => string | undefined; url: string }): boolean {
    const proto = (req.header('x-forwarded-proto') || '').split(',')[0]?.trim().toLowerCase();
    return proto === 'https' || req.url.startsWith('https://');
  }

  function buildRefreshCookieHeader(value: string, maxAgeSeconds: number, secure: boolean): string {
    const attrs = [
      `${REFRESH_COOKIE_NAME}=${encodeURIComponent(value)}`,
      'HttpOnly',
      'SameSite=Lax',
      'Path=/api/auth',
      `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
    ];
    if (secure) attrs.push('Secure');
    return attrs.join('; ');
  }

  async function issueTokenPair(member: FamilyMemberRow): Promise<{
    accessToken: string;
    token: string;
    refreshToken: string;
    expiresIn: number;
  }> {
    const accessToken = signAccessJwt(member.id, member.role, jwtSecret, ACCESS_TOKEN_TTL_SECONDS);
    const refreshToken = createRefreshTokenValue();
    const now = Date.now();
    await repo.purgeExpiredRefreshTokens().catch(() => {
      // non-fatal background hygiene
    });
    await repo.saveRefreshToken({
      token_hash: hashRefreshToken(refreshToken),
      member_id: member.id,
      expires_at: new Date(now + REFRESH_TOKEN_TTL_MS).toISOString(),
      created_at: new Date(now).toISOString(),
    });
    return {
      accessToken,
      token: accessToken,
      refreshToken,
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    };
  }

  async function runLiveBreachLookup(query: string, queryType: string, memberId: string): Promise<BreachScanRun> {
    const cleanQuery = query.trim();
    const detectedType = detectBreachQueryType(cleanQuery);
    const resolvedType =
      queryType === 'auto' || (queryType === 'alias' && detectedType === 'email') ? detectedType : queryType;
    const normalized = normalizeIdentifierForLeakSearch(cleanQuery, resolvedType);
    const sourcesChecked: string[] = [];
    let xposedRun: BreachScanRun | null = null;
    let leakRes: ReturnType<typeof parseLeakCheckResponse> | null = null;
    let hrRes: ReturnType<typeof parseHudsonRockResponse> | null = null;

    const tasks: Array<Promise<void>> = [];

    if (resolvedType === 'email') {
      sourcesChecked.push('XposedOrNot');
      tasks.push(
        fetchJson(`https://api.xposedornot.com/v1/breach-analytics?email=${encodeURIComponent(normalized)}`).then((raw) => {
          if (raw !== null) {
            xposedRun = parseXposedOrNotResponse(normalized, raw, undefined, memberId);
          }
        }),
      );
    }

    if (normalized.length >= 3) {
      sourcesChecked.push('LeakCheck');
      tasks.push(
        fetchJson(`https://leakcheck.io/api/public?check=${encodeURIComponent(normalized)}`).then((raw) => {
          if (raw !== null) {
            leakRes = parseLeakCheckResponse(cleanQuery, resolvedType, raw);
          }
        }),
      );
    }

    let hrEndpoint: string | null = null;
    if (resolvedType === 'email') {
      hrEndpoint = `https://cavalier.hudsonrock.com/api/json/v2/osint-tools/search-by-email?email=${encodeURIComponent(normalized)}`;
    } else if ((resolvedType === 'alias' || resolvedType === 'name') && normalized.length >= 3) {
      hrEndpoint = `https://cavalier.hudsonrock.com/api/json/v2/osint-tools/search-by-username?username=${encodeURIComponent(normalized)}`;
    } else if (resolvedType === 'ip') {
      hrEndpoint = `https://cavalier.hudsonrock.com/api/json/v2/osint-tools/search-by-ip?ip=${encodeURIComponent(normalized)}`;
    }

    if (hrEndpoint) {
      sourcesChecked.push('Hudson Rock');
      tasks.push(
        fetchJson(hrEndpoint).then((raw) => {
          if (raw !== null) {
            hrRes = parseHudsonRockResponse(cleanQuery, resolvedType, raw);
          }
        }),
      );
    }

    await Promise.all(tasks);

    return mergeBreachScanRuns({
      query: cleanQuery,
      queryType: resolvedType,
      memberId,
      xposed: xposedRun,
      leakCheck: leakRes,
      hudsonRock: hrRes,
      sourcesChecked,
    });
  }

  async function upsertBreachScanRun(memberId: string, run: BreachScanRun): Promise<void> {
    const key = run.queryType === 'email' ? run.query.trim().toLowerCase() : run.query.trim();
    const existing = await repo.getBreachScan(memberId, key);
    const now = new Date().toISOString();
    await repo.upsertBreachScan({
      id: existing?.id ?? shortId('bscan'),
      member_id: memberId,
      query: key,
      query_type: run.queryType,
      checked_at: now,
      breach_count: run.breachCount,
      paste_count: run.pasteCount,
      stealer_count: run.stealerCount,
      risk_label: run.riskLabel,
      risk_score: run.riskScore,
      exposed_data_classes: run.exposedDataClasses,
      sources_checked: run.sourcesChecked,
      breaches: run.breaches,
    });
  }

  async function buildBreachState(user: FamilyMemberRow) {
    const [scans, resolvedRows, stepRows] = await Promise.all([
      repo.listBreachScans(user.id),
      repo.listResolvedBreaches(user.id),
      repo.listCompletedProtectionSteps(user.id),
    ]);
    const resolvedMap: Record<string, string[]> = {};
    for (const row of resolvedRows) {
      const list = resolvedMap[row.query_key] ?? [];
      list.push(row.breach_name);
      resolvedMap[row.query_key] = list;
    }
    const completedSteps = stepRows.map((s) => s.step_id);

    const catCounts: Record<string, number> = {};
    for (const c of SENSITIVE_DATA_CATEGORIES) catCounts[c.id] = 0;

    for (const scan of scans) {
      const resolvedSet = new Set(resolvedMap[scan.query.toLowerCase()] ?? []);
      for (const br of scan.breaches || []) {
        if (resolvedSet.has(br.name)) continue;
        for (const cid of classifyExposedDataCategories(br.exposedData || [])) {
          catCounts[cid] = (catCounts[cid] ?? 0) + 1;
        }
      }
    }

    return {
      scans: scans.map(serializeBreachScan),
      resolvedBreaches: resolvedMap,
      completedProtectionSteps: completedSteps,
      categoryCounts: catCounts,
      categories: SENSITIVE_DATA_CATEGORIES,
      protectionPlan: buildProtectionPlan(catCounts, completedSteps, sanitizeSensitiveIdentity(user.sensitive_identity)),
    };
  }

  async function ingestImapReplies(force = false): Promise<{ checkedMessages: number; matchedCount: number }> {
    const settings = await repo.getEmailSettings();
    const enabled = Boolean(
      settings.smtp_username &&
        settings.smtp_password_encrypted &&
        (settings.mode !== 'container_mailserver' || settings.container_enable_imap),
    );
    imapStatus.enabled = enabled;
    imapStatus.pollMinutes = settings.imap_poll_minutes || 15;

    if (!force) {
      if (!enabled) return { checkedMessages: 0, matchedCount: 0 };
      const active = await repo.listActiveRequests();
      if (active.length === 0) return { checkedMessages: 0, matchedCount: 0 };
    }

    let checkedMessages = 0;
    let incoming: Awaited<ReturnType<typeof pollImapReplies>>['replies'] = [];
    try {
      const res = await pollImapReplies(settings, 60, force);
      checkedMessages = res.checkedMessages;
      incoming = res.replies;
    } catch (err) {
      imapStatus.lastCheckedAt = new Date().toISOString();
      imapStatus.lastError = (err instanceof Error ? err.message : String(err)).replace(/^VALIDATION:/, '').slice(0, 240);
      throw err;
    }

    const [brokers, members, activeReqs] = await Promise.all([
      repo.listBrokers(),
      repo.listMembers(),
      repo.listActiveRequests(),
    ]);
    const brokerById = new Map(brokers.map((b) => [b.id, b]));
    const memberById = new Map(members.map((m) => [m.id, m]));

    let matched = 0;
    for (const item of incoming) {
      let req = item.reference_id ? await repo.getRequestByReferenceId(item.reference_id) : null;
      if (!req && item.from) {
        const senderDomain = emailDomain(item.from);
        if (senderDomain && !GENERIC_MAIL_DOMAINS.has(senderDomain)) {
          const candidates = activeReqs.filter((cand) => {
            const broker = brokerById.get(cand.broker_id);
            if (!broker) return false;
            const bd = emailDomain(broker.privacy_email);
            return bd === senderDomain || senderDomain.endsWith(`.${bd}`) || bd.endsWith(`.${senderDomain}`);
          });
          if (candidates.length === 1) {
            req = candidates[0]!;
          } else if (candidates.length > 1) {
            const toSet = new Set(item.to || []);
            req = candidates.find((c) => toSet.has((memberById.get(c.member_id)?.privacy_email || '').toLowerCase())) ?? candidates[0]!;
          }
        }
      }
      if (!req) continue;

      const member = memberById.get(req.member_id);
      const broker = brokerById.get(req.broker_id);
      if (!member || !broker) continue;

      const msgId = item.message_id;
      if (msgId && req.correspondence.some((c) => c.message_id === msgId)) continue;
      const fallbackSubject = item.subject || `Reply from ${broker.name} [${req.reference_id}]`;
      if (
        req.correspondence.some(
          (c) => c.direction === 'inbound' && c.subject === fallbackSubject && c.body.slice(0, 200) === item.body.slice(0, 200),
        )
      ) {
        continue;
      }

      const analysis = classifyBrokerReply(item.body, member, broker, req.reference_id);
      const now = new Date().toISOString();
      const updated: RemovalRequestRow = {
        ...req,
        status: analysis.recommendedStatus,
        last_excuse_type: analysis.excuseType,
        broker_ticket_id: analysis.extractedTicketId || req.broker_ticket_id,
        last_activity_at: now,
        last_error: null,
        last_error_at: null,
      };
      await repo.updateRequest(updated);
      await repo.insertLog({
        id: shortId('msg', 10),
        request_id: req.id,
        direction: 'inbound',
        timestamp: now,
        subject: fallbackSubject,
        body: item.body,
        excuse_type: analysis.excuseType,
        message_id: msgId || null,
      });
      matched += 1;
    }

    imapStatus.lastCheckedAt = new Date().toISOString();
    imapStatus.lastMatchedCount = matched;
    imapStatus.lastError = null;
    return { checkedMessages, matchedCount: matched };
  }

  const app = new Hono();

  // CORS — allow configured origins without wildcard on authenticated endpoints
  app.use(
    '/api/*',
    cors({
      origin: (origin) => {
        if (!origin) return undefined;
        if (allowedOrigins.includes(origin)) return origin;
        if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
        return undefined;
      },
      allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization'],
      credentials: true,
    }),
  );

  app.get('/api/health', (c) => c.json({ status: 'ok', runtime: 'hono', store: repo.kind }));

  // --- Auth ---

  app.get('/api/auth/status', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    const hasAccounts = (await repo.countMembers()) > 0;
    const hasRefreshCookie = Boolean(parseCookieValue(c.req.header('cookie'), REFRESH_COOKIE_NAME));
    return c.json({ hasAccounts, hasRefreshCookie, user: user ? serializeMember(user) : null });
  });

  app.post('/api/auth/onboarding', async (c) => {
    const parsed = await parseBody(c, OnboardingSchema);
    if (!parsed.ok) return c.json({ detail: parsed.error }, 400);
    if ((await repo.countMembers()) > 0) {
      return c.json({ detail: 'Admin account already registered.' }, 409);
    }
    const p = parsed.data;
    const admin: FamilyMemberRow = {
      id: shortId('mem'),
      role: 'admin',
      full_name: p.fullName.trim(),
      relationship: 'Admin',
      privacy_email: p.privacyEmail.toLowerCase(),
      password_hash: hashPassword(p.password),
      jurisdiction: p.jurisdiction,
      city: p.city.trim(),
      region: p.region.trim(),
      aliases: p.aliases.map((a) => a.trim()).filter(Boolean),
      sensitive_identity: {},
      created_at: new Date().toISOString(),
    };
    const saved = await repo.insertMember(admin);
    const pair = await issueTokenPair(saved);
    c.header(
      'Set-Cookie',
      buildRefreshCookieHeader(pair.refreshToken, Math.floor(REFRESH_TOKEN_TTL_MS / 1000), isHttpsRequest(c.req)),
    );
    return c.json({ ...pair, user: serializeMember(saved) }, 201);
  });

  app.post('/api/auth/login', async (c) => {
    const parsed = await parseBody(c, LoginSchema);
    if (!parsed.ok) return c.json({ detail: parsed.error }, 400);
    const member = await repo.getMemberByEmail(parsed.data.email.toLowerCase());
    if (!member || !verifyPassword(parsed.data.password, member.password_hash)) {
      return c.json({ detail: 'Invalid email or password.' }, 401);
    }
    const pair = await issueTokenPair(member);
    c.header(
      'Set-Cookie',
      buildRefreshCookieHeader(pair.refreshToken, Math.floor(REFRESH_TOKEN_TTL_MS / 1000), isHttpsRequest(c.req)),
    );
    return c.json({ ...pair, user: serializeMember(member) });
  });

  app.post('/api/auth/refresh', async (c) => {
    const cookieToken = parseCookieValue(c.req.header('cookie'), REFRESH_COOKIE_NAME);
    let bodyToken = '';
    try {
      const raw = (await c.req.json()) as { refreshToken?: unknown };
      if (typeof raw?.refreshToken === 'string') bodyToken = raw.refreshToken.trim();
    } catch {
      // empty or non-JSON body is allowed when refresh token is supplied via HttpOnly cookie
    }
    const candidate = cookieToken || bodyToken;
    if (!candidate) {
      return c.json({ detail: 'Session expired. Please sign in again.', code: 'REFRESH_MISSING' }, 401);
    }

    const tokenHash = hashRefreshToken(candidate);
    const stored = await repo.getRefreshToken(tokenHash);
    if (!stored || stored.expires_at <= new Date().toISOString()) {
      if (stored) await repo.deleteRefreshToken(tokenHash);
      c.header('Set-Cookie', buildRefreshCookieHeader('', 0, isHttpsRequest(c.req)));
      return c.json({ detail: 'Session expired. Please sign in again.', code: 'REFRESH_INVALID' }, 401);
    }

    const member = await repo.getMemberById(stored.member_id);
    if (!member) {
      await repo.deleteRefreshToken(tokenHash);
      c.header('Set-Cookie', buildRefreshCookieHeader('', 0, isHttpsRequest(c.req)));
      return c.json({ detail: 'Session expired. Please sign in again.', code: 'REFRESH_INVALID' }, 401);
    }

    // Rotate refresh token on every use.
    await repo.deleteRefreshToken(tokenHash);
    const pair = await issueTokenPair(member);
    c.header(
      'Set-Cookie',
      buildRefreshCookieHeader(pair.refreshToken, Math.floor(REFRESH_TOKEN_TTL_MS / 1000), isHttpsRequest(c.req)),
    );
    return c.json({ ...pair, user: serializeMember(member) });
  });

  app.post('/api/auth/logout', async (c) => {
    const bearer = extractBearerToken(c.req.header('authorization'));
    if (bearer) sessions.revoke(bearer);

    const cookieToken = parseCookieValue(c.req.header('cookie'), REFRESH_COOKIE_NAME);
    let bodyToken = '';
    try {
      const raw = (await c.req.json()) as { refreshToken?: unknown };
      if (typeof raw?.refreshToken === 'string') bodyToken = raw.refreshToken.trim();
    } catch {
      // ignore empty body
    }
    const candidate = cookieToken || bodyToken;
    if (candidate) {
      await repo.deleteRefreshToken(hashRefreshToken(candidate));
    }
    c.header('Set-Cookie', buildRefreshCookieHeader('', 0, isHttpsRequest(c.req)));
    return c.json({ ok: true });
  });

  // --- Account Profile & Vault ---

  app.put('/api/account/profile', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    const parsed = await parseBody(c, ProfileUpdateSchema);
    if (!parsed.ok) return c.json({ detail: parsed.error }, 400);
    const p = parsed.data;

    const newEmail = p.privacyEmail.toLowerCase().trim();
    const existing = await repo.getMemberByEmail(newEmail);
    if (existing && existing.id !== user.id) {
      return c.json({ detail: 'Email is already assigned to another account.' }, 409);
    }

    const dob = p.dateOfBirth.trim();
    if (dob && !/^\d{4}-\d{2}-\d{2}$/.test(dob)) {
      return c.json({ detail: 'Date of birth must use YYYY-MM-DD format.' }, 400);
    }

    const cleanIps: string[] = [];
    for (const rawIp of p.ips.slice(0, 10)) {
      const candidate = rawIp.trim();
      if (!candidate) continue;
      if (net.isIP(candidate) !== 4) {
        return c.json({ detail: `Invalid IPv4 address: ${candidate}` }, 400);
      }
      cleanIps.push(candidate);
    }

    const cleanPhones = p.phones.map((ph) => ph.trim().slice(0, 32)).filter(Boolean).slice(0, 10);
    const cleanAliases = Array.from(new Set(p.aliases.map((a) => a.trim().slice(0, 80)).filter(Boolean))).slice(0, 15);

    const vault: SensitiveIdentityStored = { ...(user.sensitive_identity || {}) };
    if (dob) vault.dateOfBirth = dob;
    else delete vault.dateOfBirth;

    const street = p.streetAddress.trim();
    if (street) vault.streetAddress = street;
    else delete vault.streetAddress;

    const postal = p.postalCode.trim();
    if (postal) vault.postalCode = postal;
    else delete vault.postalCode;

    vault.phones = cleanPhones;
    vault.ips = cleanIps;

    try {
      for (const [field, inputVal, clearFlag] of [
        ['ssn', p.ssnInput, p.clearSsn],
        ['passport', p.passportInput, p.clearPassport],
        ['govId', p.govIdInput, p.clearGovId],
      ] as const) {
        if (clearFlag) {
          delete vault[field];
        } else if (inputVal && inputVal.trim()) {
          const tok = createMaskedToken(inputVal.trim(), field);
          if (tok) vault[field] = tok;
        }
      }
    } catch (err) {
      return c.json({ detail: err instanceof Error ? err.message : 'Invalid sensitive identifier.' }, 400);
    }

    const updated = await repo.updateMember({
      ...user,
      full_name: p.fullName.trim(),
      privacy_email: newEmail,
      jurisdiction: p.jurisdiction,
      city: p.city.trim(),
      region: p.region.trim(),
      aliases: cleanAliases,
      sensitive_identity: vault,
    });
    return c.json({ user: serializeMember(updated) });
  });

  // --- Members (Accounts) ---

  app.get('/api/members', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    if (user.role === 'admin') {
      const rows = await repo.listMembers();
      return c.json(rows.map(serializeMember));
    }
    return c.json([serializeMember(user)]);
  });

  app.post('/api/members', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    if (user.role !== 'admin') return c.json({ detail: 'Admin privileges required.' }, 403);
    const parsed = await parseBody(c, MemberCreateSchema);
    if (!parsed.ok) return c.json({ detail: parsed.error }, 400);
    const p = parsed.data;
    if (await repo.getMemberByEmail(p.privacyEmail.toLowerCase())) {
      return c.json({ detail: 'Email is already assigned to another account.' }, 409);
    }
    const created = await repo.insertMember({
      id: shortId('mem'),
      role: p.role,
      full_name: p.fullName.trim(),
      relationship: p.relationship.trim() || 'Family',
      privacy_email: p.privacyEmail.toLowerCase(),
      password_hash: hashPassword(p.password),
      jurisdiction: p.jurisdiction,
      city: p.city.trim(),
      region: p.region.trim(),
      aliases: p.aliases.map((a) => a.trim()).filter(Boolean),
      sensitive_identity: {},
      created_at: new Date().toISOString(),
    });
    return c.json(serializeMember(created), 201);
  });

  app.delete('/api/members/:memberId', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    if (user.role !== 'admin') return c.json({ detail: 'Admin privileges required.' }, 403);
    const memberId = c.req.param('memberId');
    if (memberId === user.id) return c.json({ detail: 'Cannot delete currently signed-in account.' }, 400);
    const member = await repo.getMemberById(memberId);
    if (!member) return c.json({ detail: 'Account not found.' }, 404);
    if (member.role === 'admin' && (await repo.countAdmins()) <= 1) {
      return c.json({ detail: 'At least one admin account must remain.' }, 400);
    }
    await repo.deleteMemberRefreshTokens(memberId);
    await repo.deleteMember(memberId);
    return c.body(null, 204);
  });

  // --- Brokers ---

  app.get('/api/brokers', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    const [brokers, cfg] = await Promise.all([repo.listBrokers(), repo.getBrokerSyncConfig()]);
    return c.json({
      brokers: brokers.map(serializeBroker),
      brokerSync: {
        githubJsonUrl: cfg.github_json_url,
        lastSyncedAt: cfg.last_synced_at,
        lastAddedCount: cfg.last_added_count,
        lastUpdatedCount: cfg.last_updated_count,
      },
    });
  });

  app.post('/api/brokers', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    if (user.role !== 'admin') return c.json({ detail: 'Admin privileges required.' }, 403);
    const parsed = await parseBody(c, BrokerCreateSchema);
    if (!parsed.ok) return c.json({ detail: parsed.error }, 400);
    const p = parsed.data;
    const category = VALID_CATEGORIES.has(p.category) ? p.category : 'People Search';
    try {
      const optParsed = new URL(p.optOutUrl);
      if (optParsed.protocol !== 'https:' || optParsed.username || optParsed.password) {
        return c.json({ detail: 'Opt-out URL must be a valid HTTPS URL.' }, 400);
      }
    } catch {
      return c.json({ detail: 'Opt-out URL must be a valid HTTPS URL.' }, 400);
    }
    const tpl = (p.searchUrlTemplate || '').trim() || null;
    if (tpl) {
      try {
        const probe = new URL(
          tpl.replaceAll('{name}', 'sample').replaceAll('{first}', 'sample').replaceAll('{last}', 'sample').replaceAll('{slug}', 'sample'),
        );
        if (probe.protocol !== 'https:' || probe.username || probe.password) {
          return c.json({ detail: 'Search URL template must be a public HTTPS URL.' }, 400);
        }
      } catch {
        return c.json({ detail: 'Search URL template must be a public HTTPS URL.' }, 400);
      }
    }
    if (await repo.findBrokerByNameInsensitive(p.name.trim())) {
      return c.json({ detail: 'A broker with that name already exists.' }, 409);
    }
    const created = await repo.upsertBroker({
      id: shortId('brk'),
      name: p.name.trim(),
      privacy_email: p.privacyEmail.toLowerCase(),
      opt_out_url: p.optOutUrl.trim(),
      search_url_template: tpl,
      category,
      registries: [],
      supports_email_opt_out: true,
      typical_difficulty: 'Medium',
      notes: '',
    });
    return c.json(serializeBroker(created), 201);
  });

  app.delete('/api/brokers/:brokerId', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    if (user.role !== 'admin') return c.json({ detail: 'Admin privileges required.' }, 403);
    const brokerId = c.req.param('brokerId');
    const broker = await repo.getBrokerById(brokerId);
    if (!broker) return c.json({ detail: 'Broker not found.' }, 404);
    await repo.deleteBroker(brokerId);
    return c.body(null, 204);
  });

  app.post('/api/brokers/sync', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    if (user.role !== 'admin') return c.json({ detail: 'Admin privileges required.' }, 403);
    const parsed = await parseBody(c, BrokerSyncSchema);
    if (!parsed.ok) return c.json({ detail: parsed.error }, 400);
    const cfg = await repo.getBrokerSyncConfig();
    const rawUrl = (parsed.data.githubJsonUrl || cfg.github_json_url || '').trim();
    let urlObj: URL;
    try {
      urlObj = new URL(rawUrl);
    } catch {
      return c.json({ detail: 'Broker sync URL must be a valid HTTPS URL.' }, 400);
    }
    if (urlObj.protocol !== 'https:' || urlObj.username || urlObj.password) {
      return c.json({ detail: 'Broker sync URL must be a valid HTTPS URL.' }, 400);
    }
    if (!ALLOWED_GITHUB_HOSTS.has(urlObj.hostname.toLowerCase())) {
      return c.json({ detail: 'Only raw.githubusercontent.com, gist.githubusercontent.com, or api.github.com URLs are allowed.' }, 400);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    let data: unknown;
    try {
      const resp = await fetch(rawUrl, {
        signal: controller.signal,
        headers: { Accept: 'application/json', 'User-Agent': 'BrokerShield-HomeLab/1.0' },
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const text = await resp.text();
      if (text.length > 1024 * 1024) return c.json({ detail: 'Remote brokers JSON exceeds 1 MB limit.' }, 413);
      data = JSON.parse(text) as unknown;
    } catch (err) {
      return c.json({ detail: `GitHub sync failed: ${err instanceof Error ? err.message : String(err)}` }, 502);
    } finally {
      clearTimeout(timer);
    }

    const items = Array.isArray(data)
      ? data
      : data && typeof data === 'object' && Array.isArray((data as { brokers?: unknown }).brokers)
        ? (data as { brokers: unknown[] }).brokers
        : null;
    if (!items) return c.json({ detail: 'JSON must contain a "brokers" array.' }, 422);

    let added = 0;
    let updated = 0;
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const bid = String(rec.id || '').trim().toLowerCase();
      const name = String(rec.name || '').trim();
      const email = String(rec.privacyEmail || '').trim().toLowerCase();
      const optUrl = String(rec.optOutUrl || '').trim();
      if (!/^[a-z0-9][a-z0-9-_]{1,63}$/.test(bid) || name.length < 2 || !email.includes('@')) continue;
      try {
        const parsedOpt = new URL(optUrl);
        if (parsedOpt.protocol !== 'https:' && parsedOpt.protocol !== 'http:') continue;
      } catch {
        continue;
      }
      const cat = VALID_CATEGORIES.has(String(rec.category || '')) ? String(rec.category) : 'People Search';
      const regs = Array.isArray(rec.registries) ? rec.registries.map(String) : ['CA CPPA'];
      const diff = ['Low', 'Medium', 'High'].includes(String(rec.typicalDifficulty || ''))
        ? String(rec.typicalDifficulty)
        : 'Medium';
      const notes = String(rec.notes || '').slice(0, 300);

      const existing = await repo.getBrokerById(bid);
      if (!existing) {
        await repo.upsertBroker({
          id: bid,
          name,
          privacy_email: email,
          opt_out_url: optUrl,
          search_url_template: typeof rec.searchUrlTemplate === 'string' ? rec.searchUrlTemplate : null,
          category: cat,
          registries: regs,
          supports_email_opt_out: rec.supportsEmailOptOut !== false,
          typical_difficulty: diff,
          notes,
        });
        added += 1;
      } else if (
        existing.name !== name ||
        existing.privacy_email !== email ||
        existing.opt_out_url !== optUrl ||
        existing.category !== cat
      ) {
        await repo.upsertBroker({
          ...existing,
          name,
          privacy_email: email,
          opt_out_url: optUrl,
          category: cat,
          registries: regs,
          typical_difficulty: diff,
          notes,
        });
        updated += 1;
      }
    }

    await repo.saveBrokerSyncConfig({
      id: 1,
      github_json_url: rawUrl,
      last_synced_at: new Date().toISOString(),
      last_added_count: added,
      last_updated_count: updated,
    });
    return c.json({ addedCount: added, updatedCount: updated });
  });

  // --- Requests & Correspondence ---

  app.get('/api/requests', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    const memberIdParam = c.req.query('memberId');
    const filterId = user.role !== 'admin' ? user.id : memberIdParam && memberIdParam !== 'all' ? memberIdParam : undefined;
    const rows = await repo.listRequests(filterId);
    return c.json(
      rows.map((r) => ({
        id: r.id,
        referenceId: r.reference_id,
        memberId: r.member_id,
        brokerId: r.broker_id,
        status: r.status,
        sentAt: r.sent_at,
        lastActivityAt: r.last_activity_at,
        deadlineAt: r.deadline_at,
        followUpCount: r.follow_up_count,
        brokerTicketId: r.broker_ticket_id,
        lastExcuseType: r.last_excuse_type,
        lastError: r.last_error,
        lastErrorAt: r.last_error_at,
        correspondence: r.correspondence.map((l) => ({
          id: l.id,
          direction: l.direction,
          timestamp: l.timestamp,
          subject: l.subject,
          body: l.body,
          excuseType: l.excuse_type,
        })),
      })),
    );
  });

  app.get('/api/scans', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    const memberIdParam = c.req.query('memberId');
    const filterId = user.role !== 'admin' ? user.id : memberIdParam && memberIdParam !== 'all' ? memberIdParam : undefined;
    const rows = await repo.listScans(filterId, 25);
    return c.json({
      scans: rows.map((s) => ({
        id: s.id,
        memberId: s.member_id,
        memberName: s.member_name,
        startedAt: s.started_at,
        completedAt: s.completed_at,
        totalChecked: s.total_checked,
        foundCount: s.found_count,
        manualCheckCount: s.manual_check_count,
        privateBrokerCount: s.private_broker_count,
        notFoundCount: s.not_found_count,
        errorCount: s.error_count,
        results: s.results,
      })),
    });
  });

  app.post('/api/scans/run', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    const parsed = await parseBody(c, ScanSchema);
    if (!parsed.ok) return c.json({ detail: parsed.error }, 400);
    const targetId = parsed.data.memberId || user.id;
    if (user.role !== 'admin' && targetId !== user.id) {
      return c.json({ detail: 'Not authorized to scan for this account.' }, 403);
    }
    const member = await repo.getMemberById(targetId);
    if (!member) return c.json({ detail: 'Account not found.' }, 404);
    const startedAt = new Date().toISOString();
    const brokers = await repo.listBrokers();
    const results = [];
    for (let i = 0; i < brokers.length; i += 6) {
      const batch = brokers.slice(i, i + 6);
      const batchRes = await Promise.all(batch.map((b) => scanBrokerLive(b, member)));
      results.push(...batchRes);
    }
    const completedAt = new Date().toISOString();
    const rec = {
      id: shortId('scan'),
      member_id: member.id,
      member_name: member.full_name,
      started_at: startedAt,
      completed_at: completedAt,
      total_checked: results.length,
      found_count: results.filter((r) => r.status === 'found').length,
      manual_check_count: results.filter((r) => r.status === 'manual_check').length,
      private_broker_count: results.filter((r) => r.status === 'private_broker').length,
      not_found_count: results.filter((r) => r.status === 'not_found').length,
      error_count: results.filter((r) => r.status === 'error').length,
      results,
    };
    await repo.replaceMemberScans(member.id, rec);
    return c.json(
      {
        scan: {
          id: rec.id,
          memberId: rec.member_id,
          memberName: rec.member_name,
          startedAt: rec.started_at,
          completedAt: rec.completed_at,
          totalChecked: rec.total_checked,
          foundCount: rec.found_count,
          manualCheckCount: rec.manual_check_count,
          privateBrokerCount: rec.private_broker_count,
          notFoundCount: rec.not_found_count,
          errorCount: rec.error_count,
          results: rec.results,
        },
      },
      201,
    );
  });

  app.post('/api/requests/scan', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    const parsed = await parseBody(c, ScanSchema);
    if (!parsed.ok) return c.json({ detail: parsed.error }, 400);
    const targetId = parsed.data.memberId || user.id;
    if (user.role !== 'admin' && targetId !== user.id) {
      return c.json({ detail: 'Not authorized to scan for this account.' }, 403);
    }
    const member = await repo.getMemberById(targetId);
    if (!member) return c.json({ detail: 'Account not found.' }, 404);
    const brokers = await repo.listBrokers();
    let added = 0;
    for (const broker of brokers) {
      if (await repo.getRequestByMemberAndBroker(member.id, broker.id)) continue;
      const now = new Date().toISOString();
      const reqId = shortId('req');
      await repo.insertRequest({
        id: reqId,
        reference_id: generateReferenceId(member.id, broker.id),
        member_id: member.id,
        broker_id: broker.id,
        status: 'queued',
        sent_at: null,
        last_activity_at: now,
        deadline_at: null,
        follow_up_count: 0,
        broker_ticket_id: null,
        last_excuse_type: null,
        last_error: null,
        last_error_at: null,
      });
      await repo.insertLog({
        id: shortId('msg', 10),
        request_id: reqId,
        direction: 'system',
        timestamp: now,
        subject: 'Added to removal queue',
        body: `Queued for deletion email to ${broker.privacy_email}. Email not sent yet.`,
        excuse_type: null,
        message_id: null,
      });
      added += 1;
    }
    return c.json({ addedCount: added }, 201);
  });

  app.post('/api/requests/queue', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    const parsed = await parseBody(c, QueueBrokersSchema);
    if (!parsed.ok) return c.json({ detail: parsed.error }, 400);
    if (user.role !== 'admin' && parsed.data.memberId !== user.id) {
      return c.json({ detail: 'Not authorized for this account.' }, 403);
    }
    const member = await repo.getMemberById(parsed.data.memberId);
    if (!member) return c.json({ detail: 'Account not found.' }, 404);
    let added = 0;
    for (const brokerId of parsed.data.brokerIds) {
      const broker = await repo.getBrokerById(brokerId);
      if (!broker) continue;
      if (await repo.getRequestByMemberAndBroker(member.id, broker.id)) continue;
      const now = new Date().toISOString();
      const reqId = shortId('req');
      await repo.insertRequest({
        id: reqId,
        reference_id: generateReferenceId(member.id, broker.id),
        member_id: member.id,
        broker_id: broker.id,
        status: 'queued',
        sent_at: null,
        last_activity_at: now,
        deadline_at: null,
        follow_up_count: 0,
        broker_ticket_id: null,
        last_excuse_type: null,
        last_error: null,
        last_error_at: null,
      });
      await repo.insertLog({
        id: shortId('msg', 10),
        request_id: reqId,
        direction: 'system',
        timestamp: now,
        subject: 'Added to removal queue',
        body: `Queued for deletion email to ${broker.privacy_email}. Email not sent yet.`,
        excuse_type: null,
        message_id: null,
      });
      added += 1;
    }
    return c.json({ addedCount: added }, 201);
  });

  app.post('/api/requests/send-queued', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    const memberIdParam = c.req.query('memberId');
    const filterId = user.role !== 'admin' ? user.id : memberIdParam && memberIdParam !== 'all' ? memberIdParam : undefined;
    const queued = await repo.listQueuedRequests(filterId);
    const settings = await repo.getEmailSettings();
    let sentCount = 0;
    let failedCount = 0;
    let lastError: string | null = null;
    for (const req of queued) {
      const now = new Date();
      const nowIso = now.toISOString();
      const member = await repo.getMemberById(req.member_id);
      const broker = await repo.getBrokerById(req.broker_id);
      if (!member || !broker) continue;
      const { subject, body } = buildDeletionLetter(member, broker, req.reference_id);
      try {
        await sendBrokerEmail(settings, member.privacy_email, broker.privacy_email, subject, body);
        await repo.updateRequest({
          ...req,
          status: 'sent',
          sent_at: req.sent_at || nowIso,
          last_activity_at: nowIso,
          deadline_at: req.deadline_at || computeDeadline(now, member.jurisdiction).toISOString(),
          last_error: null,
          last_error_at: null,
        });
        await repo.insertLog({
          id: shortId('msg', 10),
          request_id: req.id,
          direction: 'outbound',
          timestamp: nowIso,
          subject,
          body,
          excuse_type: null,
          message_id: null,
        });
        sentCount += 1;
      } catch (err) {
        const msg = (err instanceof Error ? err.message : String(err)).replace(/^VALIDATION:/, '').slice(0, 300);
        await repo.updateRequest({ ...req, last_error: msg, last_error_at: nowIso, last_activity_at: nowIso });
        await repo.insertLog({
          id: shortId('msg', 10),
          request_id: req.id,
          direction: 'error',
          timestamp: nowIso,
          subject: 'Email not sent',
          body: msg,
          excuse_type: null,
          message_id: null,
        });
        failedCount += 1;
        lastError = msg;
      }
    }
    return c.json({ sentCount, failedCount, lastError });
  });

  app.post('/api/requests/chase', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    const memberIdParam = c.req.query('memberId');
    const filterId = user.role !== 'admin' ? user.id : memberIdParam && memberIdParam !== 'all' ? memberIdParam : undefined;
    const rows = await repo.listChaseableRequests(filterId);
    const settings = await repo.getEmailSettings();
    const now = new Date();
    const nowIso = now.toISOString();
    let chasedCount = 0;

    for (const req of rows) {
      const member = await repo.getMemberById(req.member_id);
      const broker = await repo.getBrokerById(req.broker_id);
      if (!member || !broker) continue;
      const daysQuiet = (now.getTime() - new Date(req.last_activity_at).getTime()) / (24 * 60 * 60 * 1000);
      const isOverdue = Boolean(req.deadline_at && now.getTime() > new Date(req.deadline_at).getTime());
      if (!isOverdue && daysQuiet < 14) continue;
      const { subject, body } = buildChaseLetter(member, broker, req, isOverdue);
      try {
        await sendBrokerEmail(settings, member.privacy_email, broker.privacy_email, subject, body);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.startsWith('VALIDATION:')) return c.json({ detail: msg.slice(11) }, 400);
        return c.json({ detail: `SMTP delivery failed: ${msg}` }, 502);
      }
      await repo.updateRequest({
        ...req,
        follow_up_count: req.follow_up_count + 1,
        status: isOverdue ? 'final_notice' : 'sent',
        last_activity_at: nowIso,
      });
      await repo.insertLog({
        id: shortId('msg', 10),
        request_id: req.id,
        direction: 'outbound',
        timestamp: nowIso,
        subject,
        body,
        excuse_type: null,
        message_id: null,
      });
      chasedCount += 1;
    }
    return c.json({ chasedCount });
  });

  app.get('/api/requests/:requestId/preview', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    const req = await repo.getRequestById(c.req.param('requestId'));
    if (!req) return c.json({ detail: 'Request not found.' }, 404);
    if (user.role !== 'admin' && req.member_id !== user.id) {
      return c.json({ detail: 'Not authorized for this request.' }, 403);
    }
    const member = await repo.getMemberById(req.member_id);
    const broker = await repo.getBrokerById(req.broker_id);
    if (!member || !broker) return c.json({ detail: 'Associated record missing.' }, 404);
    const { subject, body } = buildDeletionLetter(member, broker, req.reference_id);
    return c.json({
      requestId: req.id,
      referenceId: req.reference_id,
      brokerName: broker.name,
      fromEmail: member.privacy_email,
      toEmail: broker.privacy_email,
      subject,
      body,
    });
  });

  app.post('/api/requests/:requestId/send', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    const req = await repo.getRequestById(c.req.param('requestId'));
    if (!req) return c.json({ detail: 'Request not found.' }, 404);
    if (user.role !== 'admin' && req.member_id !== user.id) {
      return c.json({ detail: 'Not authorized for this request.' }, 403);
    }
    const member = await repo.getMemberById(req.member_id);
    const broker = await repo.getBrokerById(req.broker_id);
    if (!member || !broker) return c.json({ detail: 'Associated record missing.' }, 404);
    const settings = await repo.getEmailSettings();
    const now = new Date();
    const nowIso = now.toISOString();
    const { subject, body } = buildDeletionLetter(member, broker, req.reference_id);
    try {
      await sendBrokerEmail(settings, member.privacy_email, broker.privacy_email, subject, body);
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      const isVal = rawMsg.startsWith('VALIDATION:');
      const msg = rawMsg.replace(/^VALIDATION:/, '').slice(0, 300);
      await repo.updateRequest({ ...req, last_error: msg, last_error_at: nowIso, last_activity_at: nowIso });
      await repo.insertLog({
        id: shortId('msg', 10),
        request_id: req.id,
        direction: 'error',
        timestamp: nowIso,
        subject: 'Email not sent',
        body: msg,
        excuse_type: null,
        message_id: null,
      });
      return c.json({ detail: `Email not sent: ${msg}` }, isVal ? 400 : 502);
    }
    await repo.updateRequest({
      ...req,
      status: 'sent',
      sent_at: nowIso,
      last_activity_at: nowIso,
      deadline_at: computeDeadline(now, member.jurisdiction).toISOString(),
      last_error: null,
      last_error_at: null,
    });
    await repo.insertLog({
      id: shortId('msg', 10),
      request_id: req.id,
      direction: 'outbound',
      timestamp: nowIso,
      subject,
      body,
      excuse_type: null,
      message_id: null,
    });
    return c.json({ id: req.id, status: 'sent', referenceId: req.reference_id });
  });

  app.post('/api/requests/:requestId/rebuttal', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    const parsed = await parseBody(c, RebuttalSchema);
    if (!parsed.ok) return c.json({ detail: parsed.error }, 400);
    const req = await repo.getRequestById(c.req.param('requestId'));
    if (!req) return c.json({ detail: 'Request not found.' }, 404);
    if (user.role !== 'admin' && req.member_id !== user.id) {
      return c.json({ detail: 'Not authorized for this request.' }, 403);
    }
    const member = await repo.getMemberById(req.member_id);
    const broker = await repo.getBrokerById(req.broker_id);
    if (!member || !broker) return c.json({ detail: 'Associated record missing.' }, 404);
    const settings = await repo.getEmailSettings();
    const nowIso = new Date().toISOString();
    const subject = parsed.data.subject.trim() || `Re: Formal Data Deletion Request [${req.reference_id}]`;
    try {
      await sendBrokerEmail(settings, member.privacy_email, broker.privacy_email, subject, parsed.data.body.trim());
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      const isVal = rawMsg.startsWith('VALIDATION:');
      const msg = rawMsg.replace(/^VALIDATION:/, '').slice(0, 300);
      await repo.updateRequest({ ...req, last_error: msg, last_error_at: nowIso, last_activity_at: nowIso });
      await repo.insertLog({
        id: shortId('msg', 10),
        request_id: req.id,
        direction: 'error',
        timestamp: nowIso,
        subject: 'Rebuttal email not sent',
        body: msg,
        excuse_type: null,
        message_id: null,
      });
      return c.json({ detail: `Email not sent: ${msg}` }, isVal ? 400 : 502);
    }
    await repo.updateRequest({
      ...req,
      status: 'rebuttal_sent',
      last_activity_at: nowIso,
      follow_up_count: req.follow_up_count + 1,
      last_error: null,
      last_error_at: null,
    });
    await repo.insertLog({
      id: shortId('msg', 10),
      request_id: req.id,
      direction: 'outbound',
      timestamp: nowIso,
      subject,
      body: parsed.data.body.trim(),
      excuse_type: null,
      message_id: null,
    });
    return c.json({ id: req.id, status: 'rebuttal_sent' });
  });

  app.post('/api/requests/:requestId/mark-removed', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    const req = await repo.getRequestById(c.req.param('requestId'));
    if (!req) return c.json({ detail: 'Request not found.' }, 404);
    if (user.role !== 'admin' && req.member_id !== user.id) {
      return c.json({ detail: 'Not authorized for this request.' }, 403);
    }
    const nowIso = new Date().toISOString();
    await repo.updateRequest({
      ...req,
      status: 'confirmed_removed',
      last_excuse_type: 'compliance_confirmed',
      last_error: null,
      last_error_at: null,
      last_activity_at: nowIso,
    });
    await repo.insertLog({
      id: shortId('msg', 10),
      request_id: req.id,
      direction: 'system',
      timestamp: nowIso,
      subject: 'Marked as removed',
      body: 'Removal request marked as confirmed removed.',
      excuse_type: null,
      message_id: null,
    });
    return c.json({ id: req.id, status: 'confirmed_removed' });
  });

  // --- Replies ---

  app.post('/api/replies/classify', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    const parsed = await parseBody(c, ReplyClassifySchema);
    if (!parsed.ok) return c.json({ detail: parsed.error }, 400);
    const req = await repo.getRequestById(parsed.data.requestId);
    if (!req) return c.json({ detail: 'Request not found.' }, 404);
    if (user.role !== 'admin' && req.member_id !== user.id) {
      return c.json({ detail: 'Not authorized for this request.' }, 403);
    }
    const member = await repo.getMemberById(req.member_id);
    const broker = await repo.getBrokerById(req.broker_id);
    if (!member || !broker) return c.json({ detail: 'Associated record missing.' }, 404);
    const result = classifyBrokerReply(parsed.data.replyText, member, broker, req.reference_id);
    if (parsed.data.applyUpdate) {
      const nowIso = new Date().toISOString();
      await repo.updateRequest({
        ...req,
        status: result.recommendedStatus,
        last_excuse_type: result.excuseType,
        broker_ticket_id: result.extractedTicketId || req.broker_ticket_id,
        last_activity_at: nowIso,
      });
      await repo.insertLog({
        id: shortId('msg', 10),
        request_id: req.id,
        direction: 'inbound',
        timestamp: nowIso,
        subject: `Reply from ${broker.name} [${req.reference_id}]`,
        body: parsed.data.replyText,
        excuse_type: result.excuseType,
        message_id: null,
      });
    }
    return c.json(result);
  });

  app.post('/api/replies/check', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    try {
      const { checkedMessages, matchedCount } = await ingestImapReplies(true);
      return c.json({
        checkedAt: imapStatus.lastCheckedAt,
        checkedMessages,
        matchedCount,
        imapStatus,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('VALIDATION:')) return c.json({ detail: msg.slice(11) }, 400);
      return c.json({ detail: msg }, 502);
    }
  });

  // --- Email Settings ---

  app.get('/api/email-settings', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    if (user.role !== 'admin') return c.json({ detail: 'Admin privileges required.' }, 403);
    const s = await repo.getEmailSettings();
    return c.json(serializeEmailSettings(s));
  });

  app.put('/api/email-settings', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    if (user.role !== 'admin') return c.json({ detail: 'Admin privileges required.' }, 403);
    const parsed = await parseBody(c, EmailSettingsSchema);
    if (!parsed.ok) return c.json({ detail: parsed.error }, 400);
    const p = parsed.data;
    const existing = await repo.getEmailSettings();
    const updated = await repo.saveEmailSettings({
      id: 1,
      mode: p.mode,
      provider_key: p.providerKey,
      smtp_host: p.smtpHost,
      smtp_port: p.smtpPort,
      smtp_security: p.smtpSecurity,
      smtp_username: p.smtpUsername,
      smtp_password_encrypted: p.smtpPassword ? encryptSecret(p.smtpPassword) : existing.smtp_password_encrypted,
      imap_host: p.imapHost,
      imap_port: p.imapPort,
      imap_security: p.imapSecurity,
      imap_folder: p.imapFolder,
      imap_poll_minutes: p.imapPollMinutes,
      imap_use_body_peek: p.imapUseBodyPeek,
      batch_delay_seconds: p.batchDelaySeconds,
      daily_send_limit: p.dailySendLimit,
      container_domain: p.containerDomain,
      container_hostname: p.containerHostname,
      container_dkim_selector: p.containerDkimSelector,
      container_enable_spf_dkim: p.containerEnableSpfDkim,
      container_enable_imap: p.containerEnableImap,
      last_verified_at: existing.last_verified_at,
    });
    if (pollMinutesHook) pollMinutesHook(updated.imap_poll_minutes);
    return c.json(serializeEmailSettings(updated));
  });

  app.post('/api/email-settings/test', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    if (user.role !== 'admin') return c.json({ detail: 'Admin privileges required.' }, 403);
    const parsed = await parseBody(c, EmailSettingsSchema);
    if (!parsed.ok) return c.json({ detail: parsed.error }, 400);
    const p = parsed.data;
    const existing = await repo.getEmailSettings();
    const temp: EmailSettingsRow = {
      ...existing,
      mode: p.mode,
      provider_key: p.providerKey,
      smtp_host: p.smtpHost,
      smtp_port: p.smtpPort,
      smtp_security: p.smtpSecurity,
      smtp_username: p.smtpUsername,
      imap_host: p.imapHost,
      imap_port: p.imapPort,
      imap_security: p.imapSecurity,
    };
    try {
      await verifySmtpConnection(temp, p.smtpPassword);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('VALIDATION:')) return c.json({ detail: msg.slice(11) }, 400);
      return c.json({ detail: `SMTP connection failed: ${msg}` }, 502);
    }
    const nowIso = new Date().toISOString();
    await repo.saveEmailSettings({ ...existing, last_verified_at: nowIso });
    return c.json({ ok: true, verifiedAt: nowIso, summary: 'SMTP connection verified.' });
  });

  // --- Data Breach Intelligence ---

  app.get('/api/breaches', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    return c.json(await buildBreachState(user));
  });

  app.post('/api/breaches/check', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    const parsed = await parseBody(c, BreachCheckSchema);
    if (!parsed.ok) return c.json({ detail: parsed.error }, 400);
    const run = await runLiveBreachLookup(parsed.data.query, parsed.data.queryType, user.id);
    await upsertBreachScanRun(user.id, run);
    return c.json(await buildBreachState(user));
  });

  app.post('/api/breaches/scan-profile', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    const vault = sanitizeSensitiveIdentity(user.sensitive_identity);
    const targets: Array<[string, string]> = [[user.privacy_email, 'email']];
    if (user.full_name && user.full_name.trim().length >= 3) targets.push([user.full_name.trim(), 'name']);
    for (const alias of (user.aliases || []).slice(0, 15)) {
      const trimmed = alias.trim();
      if (trimmed) targets.push([trimmed, detectBreachQueryType(trimmed)]);
    }
    for (const phone of (vault.phones || []).slice(0, 4)) {
      if (phone.trim()) targets.push([phone.trim(), 'phone']);
    }
    for (const ipAddr of (vault.ips || []).slice(0, 4)) {
      if (ipAddr.trim()) targets.push([ipAddr.trim(), 'ip']);
    }

    const seen = new Set<string>();
    for (const [query, qtype] of targets) {
      const dedupeKey = `${qtype}:${query.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const run = await runLiveBreachLookup(query, qtype, user.id);
      await upsertBreachScanRun(user.id, run);
    }
    return c.json(await buildBreachState(user));
  });

  app.get('/api/breaches/catalog', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    const q = (c.req.query('q') || '').trim().toLowerCase();
    const category = (c.req.query('category') || '').trim().toLowerCase();
    const limitRaw = Number(c.req.query('limit') || 80);
    const safeLimit = Number.isFinite(limitRaw) ? Math.max(10, Math.min(200, Math.floor(limitRaw))) : 80;

    if (catalogCache.entries.length === 0 || Date.now() - catalogCache.fetchedAt > CATALOG_TTL_MS) {
      const hibpRaw = await fetchJson('https://haveibeenpwned.com/api/v3/breaches', 10_000);
      let entries = hibpRaw ? parseHibpCatalogResponse(hibpRaw) : [];
      let source = 'Have I Been Pwned';
      if (entries.length === 0) {
        const xonRaw = await fetchJson('https://api.xposedornot.com/v1/breaches', 10_000);
        entries = xonRaw ? parseXonCatalogResponse(xonRaw) : [];
        source = 'XposedOrNot';
      }
      if (entries.length > 0) {
        catalogCache.entries = entries;
        catalogCache.source = source;
        catalogCache.fetchedAt = Date.now();
      }
    }

    const catTotals: Record<string, number> = {};
    for (const cat of SENSITIVE_DATA_CATEGORIES) catTotals[cat.id] = 0;
    for (const entry of catalogCache.entries) {
      for (const cid of entry.categories) {
        catTotals[cid] = (catTotals[cid] ?? 0) + 1;
      }
    }

    let filtered = catalogCache.entries;
    if (q) {
      filtered = filtered.filter(
        (e) =>
          e.title.toLowerCase().includes(q) ||
          e.domain.toLowerCase().includes(q) ||
          e.description.toLowerCase().includes(q) ||
          e.dataClasses.some((d) => d.toLowerCase().includes(q)),
      );
    }
    if (category && category !== 'all') {
      filtered = filtered.filter((e) => e.categories.includes(category));
    }

    return c.json({
      source: catalogCache.source || 'Public Breach Catalog',
      totalCatalogCount: catalogCache.entries.length,
      filteredCount: filtered.length,
      categoryTotals: catTotals,
      entries: filtered.slice(0, safeLimit),
    });
  });

  app.post('/api/breaches/track-catalog', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    const parsed = await parseBody(c, TrackCatalogSchema);
    if (!parsed.ok) return c.json({ detail: parsed.error }, 400);
    const p = parsed.data;
    const watchlistKey = 'global watchlist';
    const existing = await repo.getBreachScan(user.id, watchlistKey);
    const cleanData = p.dataClasses.map((d) => d.trim()).filter(Boolean);
    const entry = {
      name: p.name.trim(),
      domain: p.domain.trim(),
      industry: 'Global Watchlist',
      breachYear: p.breachYear || (p.breachDate ? p.breachDate.slice(0, 4) : 'Unknown'),
      exposedRecords: p.pwnCount,
      exposedData: cleanData,
      passwordRisk: cleanData.some((d) => d.toLowerCase().includes('password')) ? 'exposed' : 'unknown',
      verified: true,
      details: p.description.trim().slice(0, 600) || `Tracked global breach: ${p.title || p.name}.`,
      references: '',
      source: 'Global Catalog',
    };
    const nowIso = new Date().toISOString();
    if (existing) {
      const current = [...(existing.breaches || [])];
      if (!current.some((b) => b.name.toLowerCase() === entry.name.toLowerCase())) {
        current.unshift(entry);
      }
      const classes = Array.from(new Set(current.flatMap((b) => b.exposedData || []))).sort();
      const score = Math.min(100, Math.max(existing.risk_score, 30 + current.length * 8));
      const label = score >= 80 ? 'Critical' : score >= 55 ? 'High' : 'Medium';
      await repo.upsertBreachScan({
        ...existing,
        checked_at: nowIso,
        breach_count: current.length,
        exposed_data_classes: classes,
        risk_score: score,
        risk_label: label,
        breaches: current,
      });
    } else {
      await repo.upsertBreachScan({
        id: shortId('bscan'),
        member_id: user.id,
        query: watchlistKey,
        query_type: 'alias',
        checked_at: nowIso,
        breach_count: 1,
        paste_count: 0,
        stealer_count: 0,
        risk_label: 'Medium',
        risk_score: 38,
        exposed_data_classes: [...cleanData].sort(),
        sources_checked: ['Global Catalog'],
        breaches: [entry],
      });
    }
    return c.json(await buildBreachState(user));
  });

  app.post('/api/breaches/protection-step', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    const parsed = await parseBody(c, ProtectionStepSchema);
    if (!parsed.ok) return c.json({ detail: parsed.error }, 400);
    await repo.setProtectionStepCompleted(user.id, parsed.data.stepId, parsed.data.completed, shortId('pstep'));
    return c.json(await buildBreachState(user));
  });

  app.post('/api/breaches/resolve', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    const parsed = await parseBody(c, ResolveBreachSchema);
    if (!parsed.ok) return c.json({ detail: parsed.error }, 400);
    await repo.setBreachResolved(
      user.id,
      parsed.data.queryKey.trim().toLowerCase(),
      parsed.data.breachName.trim(),
      parsed.data.resolved,
      shortId('rb'),
    );
    return c.json(await buildBreachState(user));
  });

  app.get('/api/breaches/password-range/:prefix', async (c) => {
    const user = await getOptionalUser(c.req.header('authorization'));
    if (!user) return c.json({ detail: 'Authentication required.' }, 401);
    const clean = c.req.param('prefix').trim().toUpperCase();
    if (!/^[0-9A-F]{5}$/.test(clean)) {
      return c.json({ detail: 'SHA-1 prefix must be 5 hexadecimal characters.' }, 400);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const resp = await fetch(`https://api.pwnedpasswords.com/range/${clean}`, {
        signal: controller.signal,
        headers: { 'User-Agent': 'BrokerShield-HomeLab/1.0', 'Add-Padding': 'true' },
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const body = (await resp.text()).slice(0, 512 * 1024);
      return c.json({ prefix: clean, rangeText: body });
    } catch (err) {
      return c.json({ detail: `Password breach check unavailable: ${err instanceof Error ? err.message : String(err)}` }, 502);
    } finally {
      clearTimeout(timer);
    }
  });

  // --- Static Angular SPA Hosting (for unified preview server) ---
  if (options.staticDir) {
    const baseDir = path.resolve(options.staticDir);
    app.get('*', (c) => {
      if (c.req.path.startsWith('/api/')) {
        return c.json({ detail: 'Not found.' }, 404);
      }
      let reqPath: string;
      try {
        reqPath = c.req.path === '/' ? '/index.html' : decodeURIComponent(c.req.path);
      } catch {
        return c.text('Bad request', 400);
      }
      if (reqPath.includes('\0')) {
        return c.text('Bad request', 400);
      }
      const safeRel = reqPath.replace(/^\/+/, '');
      const candidate = path.resolve(baseDir, safeRel);
      const insideBase = candidate === baseDir || candidate.startsWith(baseDir + path.sep);
      if (insideBase && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        const ext = path.extname(candidate).toLowerCase();
        const mime = MIME_TYPES[ext] || 'application/octet-stream';
        const content = fs.readFileSync(candidate);
        return c.body(content, 200, { 'Content-Type': mime });
      }
      const indexFile = path.resolve(baseDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        return c.body(fs.readFileSync(indexFile), 200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
      }
      return c.html(
        '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="refresh" content="3"><title>BrokerShield — Starting</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif;background:#f7f7f7;color:#161618}.card{background:#fff;border:1px solid #e6e8ea;border-radius:14px;padding:24px 28px;text-align:center}p{margin:8px 0 0;color:#737373;font-size:13px}</style></head><body><div class="card"><strong>Starting BrokerShield…</strong><p>Building the interface bundle. This page refreshes automatically.</p></div></body></html>',
        200,
      );
    });
  }

  return {
    app,
    ingestImapReplies,
    imapStatus,
    set onPollMinutesChanged(fn: ((minutes: number) => void) | undefined) {
      pollMinutesHook = fn;
    },
    get onPollMinutesChanged() {
      return pollMinutesHook;
    },
  };
}
