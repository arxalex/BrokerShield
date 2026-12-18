import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { createServer as createViteServer } from 'vite';
import {
  DATA_BROKERS_CATALOG,
  JURISDICTIONS,
  calculateStatutoryDeadline,
  classifyBrokerReply,
  generateChaseLetter,
  generateDeletionLetter,
  generateReferenceId,
  isRequestQuietOrOverdue,
  validateEmailSettings,
} from './src/lib/brokerEngine';
import type {
  EmailSettings,
  EmailSettingsInput,
  FamilyMember,
  JurisdictionCode,
  RemovalRequest,
} from './src/types/homelab';

interface StoredState {
  members: FamilyMember[];
  requests: RemovalRequest[];
  emailSettings: EmailSettings;
  encryptedSmtpSecret: string | null;
}

const ROOT_DIR = process.cwd();
const CONFIG_DIR = path.resolve(
  process.env.BROKERSHIELD_CONFIG_DIR?.trim() || path.join(ROOT_DIR, '.config', 'brokershield'),
);
const STATE_FILE = path.resolve(CONFIG_DIR, 'state.json');
const KEY_FILE = path.resolve(CONFIG_DIR, '.secret.key');

const BLOCKED_HOSTS = new Set([
  '169.254.169.254',
  '169.254.170.2',
  'metadata.google.internal',
  'metadata',
  'fd00:ec2::254',
]);

function getEncryptionKey(): Buffer {
  const envKey = process.env.BROKERSHIELD_SECRET_KEY?.trim();
  if (envKey) {
    return crypto.createHash('sha256').update(envKey).digest();
  }
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  if (fs.existsSync(KEY_FILE)) {
    const raw = fs.readFileSync(KEY_FILE, 'utf-8').trim();
    if (/^[0-9a-f]{64}$/i.test(raw)) {
      return Buffer.from(raw, 'hex');
    }
  }
  const generated = crypto.randomBytes(32);
  fs.writeFileSync(KEY_FILE, generated.toString('hex'), { encoding: 'utf-8', mode: 0o600 });
  return generated;
}

function encryptSecret(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf-8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
}

function decryptSecret(payload: string | null): string {
  if (!payload) return '';
  const parts = payload.split('.');
  if (parts.length !== 3) return '';
  try {
    const key = getEncryptionKey();
    const iv = Buffer.from(parts[0], 'base64');
    const tag = Buffer.from(parts[1], 'base64');
    const data = Buffer.from(parts[2], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf-8');
  } catch {
    return '';
  }
}

function assertSafeMailHost(host: string): string {
  const normalized = host.trim().toLowerCase();
  if (!normalized || BLOCKED_HOSTS.has(normalized) || normalized.startsWith('169.254.')) {
    throw new Error('Invalid or restricted mail server host.');
  }
  if (!/^[a-z0-9.-]+$/.test(normalized)) {
    throw new Error('Mail server hostname contains invalid characters.');
  }
  return normalized;
}

function resolveSmtpTransport(
  settings: EmailSettings | EmailSettingsInput,
  storedEncryptedSecret: string | null,
  overridePassword?: string,
) {
  const host = assertSafeMailHost(
    settings.mode === 'container_mailserver' ? 'mailserver' : settings.smtpHost,
  );
  const port = settings.mode === 'container_mailserver' ? 587 : Number(settings.smtpPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('SMTP port must be between 1 and 65535.');
  }

  const username = settings.smtpUsername.trim();
  const password =
    overridePassword && overridePassword.trim().length > 0
      ? overridePassword.trim()
      : decryptSecret(storedEncryptedSecret);

  if (settings.mode === 'provider' && (!username || !password)) {
    throw new Error('Configure SMTP username and password in Email settings first.');
  }

  return nodemailer.createTransport({
    host,
    port,
    secure: settings.smtpSecurity === 'SSL_TLS',
    requireTLS: settings.smtpSecurity === 'STARTTLS',
    ignoreTLS: settings.smtpSecurity === 'NONE',
    auth: username && password ? { user: username, pass: password } : undefined,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 12000,
  });
}

async function sendRealEmail(
  state: StoredState,
  fromAddr: string,
  toAddr: string,
  subject: string,
  body: string,
): Promise<void> {
  const transport = resolveSmtpTransport(state.emailSettings, state.encryptedSmtpSecret);
  await transport.sendMail({
    from: fromAddr,
    to: toAddr,
    subject,
    text: body,
    headers: { 'X-BrokerShield-Automation': 'statutory-privacy-request' },
  });
}

function createEmptyState(): StoredState {
  return {
    members: [],
    requests: [],
    emailSettings: {
      mode: 'provider',
      providerKey: 'gmail',
      smtpHost: 'smtp.gmail.com',
      smtpPort: 587,
      smtpSecurity: 'STARTTLS',
      smtpUsername: '',
      hasPassword: false,
      imapHost: 'imap.gmail.com',
      imapPort: 993,
      imapSecurity: 'SSL_TLS',
      imapFolder: 'INBOX',
      imapPollMinutes: 15,
      imapUseBodyPeek: true,
      batchDelaySeconds: 20,
      dailySendLimit: 35,
      containerDomain: '',
      containerHostname: '',
      containerDkimSelector: 'bs2026',
      containerEnableSpfDkim: true,
      containerEnableImap: true,
      lastVerifiedAt: null,
    },
    encryptedSmtpSecret: null,
  };
}

function loadState(): StoredState {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as StoredState;
      if (Array.isArray(parsed.members) && Array.isArray(parsed.requests) && parsed.emailSettings) {
        return parsed;
      }
    }
  } catch {
    // Re-initialize empty state if unreadable
  }
  const initial = createEmptyState();
  saveState(initial);
  return initial;
}

function saveState(state: StoredState): void {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), { encoding: 'utf-8', mode: 0o600 });
}

function sanitizeEmailSettings(state: StoredState): EmailSettings {
  return {
    ...state.emailSettings,
    hasPassword: Boolean(state.encryptedSmtpSecret),
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '512kb' }));

  let state = loadState();

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'brokershield-homelab' });
  });

  app.get('/api/state', (_req, res) => {
    res.json({
      members: state.members,
      brokers: DATA_BROKERS_CATALOG,
      requests: state.requests,
      emailSettings: sanitizeEmailSettings(state),
    });
  });

  app.get('/api/members', (_req, res) => {
    res.json(state.members);
  });

  app.post('/api/members', (req, res) => {
    const body = req.body ?? {};
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const relationship = typeof body.relationship === 'string' ? body.relationship.trim() : 'Family';
    const privacyEmail = typeof body.privacyEmail === 'string' ? body.privacyEmail.trim().toLowerCase() : '';
    const jurisdiction = body.jurisdiction as JurisdictionCode;
    const city = typeof body.city === 'string' ? body.city.trim() : '';
    const region = typeof body.region === 'string' ? body.region.trim() : '';
    const aliases = Array.isArray(body.aliases)
      ? body.aliases
          .filter((a: unknown): a is string => typeof a === 'string' && a.trim().length > 0)
          .map((a: string) => a.trim())
      : [];
    const queueStarterBrokers = body.queueStarterBrokers !== false;

    if (fullName.length < 2 || fullName.length > 160) {
      res.status(400).json({ error: 'Full name must be between 2 and 160 characters.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(privacyEmail)) {
      res.status(400).json({ error: 'Enter a valid dedicated privacy email address.' });
      return;
    }
    if (!JURISDICTIONS[jurisdiction]) {
      res.status(400).json({ error: 'Select a supported privacy jurisdiction.' });
      return;
    }
    if (state.members.some((m) => m.privacyEmail.toLowerCase() === privacyEmail)) {
      res.status(409).json({ error: 'That privacy email is already assigned to another family member.' });
      return;
    }

    const member: FamilyMember = {
      id: `mem-${crypto.randomBytes(4).toString('hex')}`,
      fullName,
      relationship: relationship || 'Family',
      privacyEmail,
      jurisdiction,
      city,
      region,
      aliases,
      createdAt: new Date().toISOString(),
    };
    state.members.push(member);

    if (queueStarterBrokers) {
      const starterIds = ['acxiom', 'spokeo', 'whitepages', 'beenverified', 'liveramp'];
      const nowIso = new Date().toISOString();
      for (const brokerId of starterIds) {
        state.requests.push({
          id: `req-${crypto.randomBytes(4).toString('hex')}`,
          referenceId: generateReferenceId(member.id, brokerId),
          memberId: member.id,
          brokerId,
          status: 'queued',
          sentAt: null,
          lastActivityAt: nowIso,
          deadlineAt: null,
          followUpCount: 0,
          brokerTicketId: null,
          lastExcuseType: null,
          correspondence: [],
        });
      }
    }

    saveState(state);
    res.status(201).json({ member, requests: state.requests });
  });

  app.delete('/api/members/:id', (req, res) => {
    const { id } = req.params;
    const exists = state.members.some((m) => m.id === id);
    if (!exists) {
      res.status(404).json({ error: 'Family member not found.' });
      return;
    }
    state.members = state.members.filter((m) => m.id !== id);
    state.requests = state.requests.filter((r) => r.memberId !== id);
    saveState(state);
    res.json({ deleted: id });
  });

  app.post('/api/requests/queue', (req, res) => {
    const memberId = typeof req.body?.memberId === 'string' ? req.body.memberId : '';
    const brokerIds: string[] = Array.isArray(req.body?.brokerIds)
      ? req.body.brokerIds.filter((b: unknown): b is string => typeof b === 'string')
      : [];

    const member = state.members.find((m) => m.id === memberId);
    if (!member) {
      res.status(404).json({ error: 'Family member not found.' });
      return;
    }
    if (brokerIds.length === 0) {
      res.status(400).json({ error: 'Select at least one data broker to queue.' });
      return;
    }

    const added: RemovalRequest[] = [];
    const nowIso = new Date().toISOString();
    for (const brokerId of brokerIds) {
      const broker = DATA_BROKERS_CATALOG.find((b) => b.id === brokerId);
      if (!broker) continue;
      const alreadyTracked = state.requests.some(
        (r) => r.memberId === member.id && r.brokerId === broker.id,
      );
      if (alreadyTracked) continue;
      const created: RemovalRequest = {
        id: `req-${crypto.randomBytes(4).toString('hex')}`,
        referenceId: generateReferenceId(member.id, broker.id),
        memberId: member.id,
        brokerId: broker.id,
        status: 'queued',
        sentAt: null,
        lastActivityAt: nowIso,
        deadlineAt: null,
        followUpCount: 0,
        brokerTicketId: null,
        lastExcuseType: null,
        correspondence: [],
      };
      state.requests.unshift(created);
      added.push(created);
    }

    saveState(state);
    res.status(201).json({ addedCount: added.length, requests: state.requests });
  });

  app.post('/api/requests/:id/send', async (req, res) => {
    const target = state.requests.find((r) => r.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Removal request not found.' });
      return;
    }
    const member = state.members.find((m) => m.id === target.memberId);
    const broker = DATA_BROKERS_CATALOG.find((b) => b.id === target.brokerId);
    if (!member || !broker) {
      res.status(400).json({ error: 'Associated member or broker missing.' });
      return;
    }

    const customBody =
      typeof req.body?.customBody === 'string' && req.body.customBody.trim().length > 20
        ? req.body.customBody.trim()
        : null;
    const letter = generateDeletionLetter(member, broker, target.referenceId);
    const bodyToSend = customBody ?? letter.body;

    try {
      await sendRealEmail(state, member.privacyEmail, broker.privacyEmail, letter.subject, bodyToSend);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SMTP delivery failed.';
      res.status(502).json({ error: `SMTP send failed: ${msg}` });
      return;
    }

    const nowIso = new Date().toISOString();
    target.status = 'sent';
    target.sentAt = target.sentAt ?? nowIso;
    target.lastActivityAt = nowIso;
    target.deadlineAt = target.deadlineAt ?? calculateStatutoryDeadline(nowIso, member.jurisdiction);
    target.correspondence.push({
      id: `msg-${crypto.randomBytes(4).toString('hex')}`,
      direction: 'outbound',
      timestamp: nowIso,
      subject: letter.subject,
      body: bodyToSend,
    });

    saveState(state);
    res.json({ request: target });
  });

  app.post('/api/requests/:id/rebuttal', async (req, res) => {
    const target = state.requests.find((r) => r.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Removal request not found.' });
      return;
    }
    const member = state.members.find((m) => m.id === target.memberId);
    const broker = DATA_BROKERS_CATALOG.find((b) => b.id === target.brokerId);
    if (!member || !broker) {
      res.status(400).json({ error: 'Associated member or broker missing.' });
      return;
    }
    const subject =
      (typeof req.body?.subject === 'string' ? req.body.subject.trim() : '') ||
      `Re: Formal Data Deletion Request [${target.referenceId}] — Statutory Rebuttal`;
    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    if (body.length < 10) {
      res.status(400).json({ error: 'Rebuttal body must be at least 10 characters.' });
      return;
    }

    try {
      await sendRealEmail(state, member.privacyEmail, broker.privacyEmail, subject, body);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SMTP delivery failed.';
      res.status(502).json({ error: `SMTP send failed: ${msg}` });
      return;
    }

    const nowIso = new Date().toISOString();
    target.status = 'rebuttal_sent';
    target.lastActivityAt = nowIso;
    target.followUpCount += 1;
    target.correspondence.push({
      id: `msg-${crypto.randomBytes(4).toString('hex')}`,
      direction: 'outbound',
      timestamp: nowIso,
      subject,
      body,
    });
    saveState(state);
    res.json({ request: target });
  });

  app.post('/api/requests/:id/mark-removed', (req, res) => {
    const target = state.requests.find((r) => r.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Removal request not found.' });
      return;
    }
    const nowIso = new Date().toISOString();
    target.status = 'confirmed_removed';
    target.lastActivityAt = nowIso;
    target.lastExcuseType = 'compliance_confirmed';
    saveState(state);
    res.json({ request: target });
  });

  app.post('/api/requests/chase', async (req, res) => {
    const memberId = typeof req.body?.memberId === 'string' ? req.body.memberId : null;
    const now = new Date();
    const nowIso = now.toISOString();
    const chasedIds: string[] = [];

    for (const item of state.requests) {
      if (memberId && memberId !== 'all' && item.memberId !== memberId) continue;
      const { isOverdue, isQuiet } = isRequestQuietOrOverdue(item, now);
      if (!isOverdue && !isQuiet) continue;

      const member = state.members.find((m) => m.id === item.memberId);
      const broker = DATA_BROKERS_CATALOG.find((b) => b.id === item.brokerId);
      if (!member || !broker) continue;

      const letter = generateChaseLetter(member, broker, item, isOverdue);
      try {
        await sendRealEmail(state, member.privacyEmail, broker.privacyEmail, letter.subject, letter.body);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'SMTP delivery failed.';
        res.status(502).json({ error: `SMTP send failed: ${msg}` });
        return;
      }

      item.followUpCount += 1;
      item.status = isOverdue ? 'final_notice' : 'sent';
      item.lastActivityAt = nowIso;
      item.correspondence.push({
        id: `msg-${crypto.randomBytes(4).toString('hex')}`,
        direction: 'outbound',
        timestamp: nowIso,
        subject: letter.subject,
        body: letter.body,
      });
      chasedIds.push(item.id);
    }

    saveState(state);
    res.json({ chasedCount: chasedIds.length, chasedIds, requests: state.requests });
  });

  app.post('/api/replies/classify', (req, res) => {
    const requestId = typeof req.body?.requestId === 'string' ? req.body.requestId : '';
    const replyText = typeof req.body?.replyText === 'string' ? req.body.replyText.trim() : '';
    const applyUpdate = Boolean(req.body?.applyUpdate);

    const target = state.requests.find((r) => r.id === requestId);
    if (!target) {
      res.status(404).json({ error: 'Removal request not found.' });
      return;
    }
    if (replyText.length < 5) {
      res.status(400).json({ error: 'Paste at least 5 characters of the broker reply.' });
      return;
    }
    const member = state.members.find((m) => m.id === target.memberId);
    const broker = DATA_BROKERS_CATALOG.find((b) => b.id === target.brokerId);
    if (!member || !broker) {
      res.status(400).json({ error: 'Associated member or broker missing.' });
      return;
    }

    const analysis = classifyBrokerReply(replyText, member, broker, target.referenceId);

    if (applyUpdate) {
      const nowIso = new Date().toISOString();
      target.status = analysis.recommendedStatus;
      target.lastExcuseType = analysis.excuseType;
      target.brokerTicketId = analysis.extractedTicketId ?? target.brokerTicketId;
      target.lastActivityAt = nowIso;
      target.correspondence.push({
        id: `msg-${crypto.randomBytes(4).toString('hex')}`,
        direction: 'inbound',
        timestamp: nowIso,
        subject: `Reply from ${broker.name} [${target.referenceId}]`,
        body: replyText,
        excuseType: analysis.excuseType,
      });
      saveState(state);
    }

    res.json({ analysis, request: target });
  });

  app.get('/api/email-settings', (_req, res) => {
    res.json(sanitizeEmailSettings(state));
  });

  app.put('/api/email-settings', (req, res) => {
    const input = req.body as EmailSettingsInput;
    const errors = validateEmailSettings(input);
    if (errors.length > 0) {
      res.status(400).json({ error: errors[0], errors });
      return;
    }

    try {
      assertSafeMailHost(input.mode === 'container_mailserver' ? 'mailserver' : input.smtpHost);
      assertSafeMailHost(input.mode === 'container_mailserver' ? 'mailserver' : input.imapHost);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid mail host.' });
      return;
    }

    const { smtpPassword, ...cleanFields } = input;
    if (typeof smtpPassword === 'string' && smtpPassword.trim().length > 0) {
      state.encryptedSmtpSecret = encryptSecret(smtpPassword.trim());
    }
    state.emailSettings = {
      ...state.emailSettings,
      ...cleanFields,
      hasPassword: Boolean(state.encryptedSmtpSecret),
    };
    saveState(state);
    res.json(sanitizeEmailSettings(state));
  });

  app.post('/api/email-settings/test', async (req, res) => {
    const input = req.body as EmailSettingsInput;
    const errors = validateEmailSettings(input);
    if (errors.length > 0) {
      res.status(400).json({ ok: false, error: errors[0], errors });
      return;
    }

    try {
      const transport = resolveSmtpTransport(input, state.encryptedSmtpSecret, input.smtpPassword);
      await transport.verify();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to connect to SMTP server.';
      res.status(502).json({ ok: false, error: `SMTP connection failed: ${msg}` });
      return;
    }

    const nowIso = new Date().toISOString();
    state.emailSettings.lastVerifiedAt = nowIso;
    saveState(state);

    const hostLabel =
      input.mode === 'container_mailserver' ? 'mailserver:587' : `${input.smtpHost}:${input.smtpPort}`;
    res.json({
      ok: true,
      verifiedAt: nowIso,
      summary: `Connected and authenticated to ${hostLabel}.`,
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT ?? 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`BrokerShield listening on http://0.0.0.0:${port} (config: ${CONFIG_DIR})`);
  });
}

startServer();
