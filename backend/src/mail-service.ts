import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import type { EmailSettingsRow, ImapReplyMessage } from './types.js';

const BLOCKED_HOSTS = new Set([
  '169.254.169.254',
  '169.254.170.2',
  'metadata.google.internal',
  'metadata',
  'fd00:ec2::254',
]);

let ephemeralEncryptionKey: Buffer | null = null;

function getEncryptionKey(): Buffer {
  const configured = (process.env.ENCRYPTION_KEY || process.env.FERNET_KEY || '').trim();
  if (configured) {
    return crypto.createHash('sha256').update(configured, 'utf8').digest();
  }
  if (!ephemeralEncryptionKey) {
    ephemeralEncryptionKey = crypto.randomBytes(32);
  }
  return ephemeralEncryptionKey;
}

export function encryptSecret(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `aes256gcm$${iv.toString('base64')}$${tag.toString('base64')}$${encrypted.toString('base64')}`;
}

export function decryptSecret(ciphertext: string | null | undefined): string {
  if (!ciphertext) return '';
  const parts = ciphertext.split('$');
  if (parts.length !== 4 || parts[0] !== 'aes256gcm') {
    throw new Error('Stored mail credential format is invalid. Re-enter password in Email Settings.');
  }
  const key = getEncryptionKey();
  const iv = Buffer.from(parts[1]!, 'base64');
  const tag = Buffer.from(parts[2]!, 'base64');
  const data = Buffer.from(parts[3]!, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

export function assertSafeHost(host: string): string {
  const normalized = host.trim().toLowerCase();
  if (!normalized || BLOCKED_HOSTS.has(normalized) || normalized.startsWith('169.254.')) {
    throw new Error('Invalid or restricted mail server host.');
  }
  if (!/^[a-z0-9.-]+$/.test(normalized)) {
    throw new Error('Mail server hostname contains invalid characters.');
  }
  return normalized;
}

export function resolveEndpoints(settings: EmailSettingsRow): {
  smtpHost: string;
  smtpPort: number;
  imapHost: string;
  imapPort: number;
} {
  if (settings.mode === 'container_mailserver') {
    return { smtpHost: 'mailserver', smtpPort: 587, imapHost: 'mailserver', imapPort: 993 };
  }
  return {
    smtpHost: assertSafeHost(settings.smtp_host),
    smtpPort: Number(settings.smtp_port),
    imapHost: assertSafeHost(settings.imap_host),
    imapPort: Number(settings.imap_port),
  };
}

function buildTransport(settings: EmailSettingsRow, password: string) {
  const { smtpHost, smtpPort } = resolveEndpoints(settings);
  const secure = settings.smtp_security === 'SSL_TLS';
  const requireTLS = settings.smtp_security === 'STARTTLS';

  return nodemailer.createTransport({
    host: smtpHost,
    port: smtpPort,
    secure,
    requireTLS,
    ignoreTLS: settings.smtp_security === 'NONE',
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 20_000,
    auth: settings.smtp_username && password ? { user: settings.smtp_username, pass: password } : undefined,
  });
}

export async function verifySmtpConnection(
  settings: EmailSettingsRow,
  overridePassword?: string | null,
): Promise<void> {
  const password =
    overridePassword && overridePassword.trim()
      ? overridePassword.trim()
      : decryptSecret(settings.smtp_password_encrypted);

  if (settings.mode === 'provider' && (!settings.smtp_username || !password)) {
    throw new Error('VALIDATION:Configure SMTP username and password before testing.');
  }

  const transporter = buildTransport(settings, password);
  try {
    await transporter.verify();
  } finally {
    transporter.close();
  }
}

export async function sendBrokerEmail(
  settings: EmailSettingsRow,
  fromAddr: string,
  toAddr: string,
  subject: string,
  body: string,
): Promise<void> {
  const password = decryptSecret(settings.smtp_password_encrypted);
  if (settings.mode === 'provider' && (!settings.smtp_username || !password)) {
    throw new Error('VALIDATION:Configure SMTP username and password in Email settings before sending.');
  }

  const transporter = buildTransport(settings, password);
  try {
    await transporter.sendMail({
      from: fromAddr,
      to: toAddr,
      subject,
      text: body,
      headers: {
        'X-BrokerShield-Automation': 'statutory-privacy-request',
      },
    });
  } finally {
    transporter.close();
  }
}

function extractEmailAddresses(value: unknown): string[] {
  if (!value) return [];
  const results: string[] = [];
  const entries = Array.isArray(value) ? value : [value];
  for (const entry of entries) {
    if (entry && typeof entry === 'object' && 'value' in entry && Array.isArray((entry as { value: unknown[] }).value)) {
      for (const item of (entry as { value: Array<{ address?: string }> }).value) {
        if (item?.address) results.push(item.address.toLowerCase());
      }
    }
  }
  return results;
}

export async function pollImapReplies(
  settings: EmailSettingsRow,
  limit = 60,
  raiseIfUnconfigured = false,
): Promise<{ checkedMessages: number; replies: ImapReplyMessage[] }> {
  if (settings.mode === 'container_mailserver' && !settings.container_enable_imap) {
    if (raiseIfUnconfigured) {
      throw new Error('VALIDATION:IMAP reply listening is disabled in Container Mail Server settings.');
    }
    return { checkedMessages: 0, replies: [] };
  }

  const { imapHost, imapPort } = resolveEndpoints(settings);
  const password = decryptSecret(settings.smtp_password_encrypted);
  if (!settings.smtp_username || !password) {
    if (raiseIfUnconfigured) {
      throw new Error('VALIDATION:Configure Email username and password in Email Settings to listen for replies.');
    }
    return { checkedMessages: 0, replies: [] };
  }

  const client = new ImapFlow({
    host: imapHost,
    port: imapPort,
    secure: settings.imap_security === 'SSL_TLS',
    auth: {
      user: settings.smtp_username,
      pass: password,
    },
    logger: false,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 20_000,
  });

  let checkedMessages = 0;
  const replies: ImapReplyMessage[] = [];
  const folder = settings.imap_folder || 'INBOX';

  try {
    await client.connect();
    const lock = await client.getMailboxLock(folder, { readOnly: Boolean(settings.imap_use_body_peek) });
    try {
      const sinceDate = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
      const searchResult = await client.search({ since: sinceDate });
      const seqs = Array.isArray(searchResult) ? searchResult.slice(-limit) : [];
      if (seqs.length === 0) return { checkedMessages: 0, replies: [] };

      for await (const msg of client.fetch(seqs, { source: true, uid: true })) {
        if (!msg.source) continue;
        checkedMessages += 1;
        const parsed = await simpleParser(msg.source);
        const subject = (parsed.subject || '').trim();
        let bodyText = (parsed.text || '').trim();
        if (!bodyText && typeof parsed.html === 'string') {
          bodyText = parsed.html
            .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
        }
        bodyText = bodyText.slice(0, 8000);

        const refMatch = `${subject}\n${bodyText}`.match(/\b(BS-\d{4}-[A-Z0-9]{6})\b/i);
        const fromAddrs = extractEmailAddresses(parsed.from);
        const toAddrs = extractEmailAddresses(parsed.to);
        const messageId = (parsed.messageId || '').trim() || `imap:${folder}:${msg.uid ?? msg.seq}`;

        replies.push({
          message_id: messageId,
          reference_id: refMatch ? refMatch[1]!.toUpperCase() : null,
          from: fromAddrs[0] || '',
          to: toAddrs,
          subject,
          body: bodyText,
        });
      }
    } finally {
      lock.release();
    }
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const sanitized = password ? rawMsg.replaceAll(password, '***') : rawMsg;
    throw new Error(sanitized.slice(0, 240) || 'IMAP connection failed.');
  } finally {
    try {
      await client.logout();
    } catch {
      // ignore disconnect errors
    }
  }

  return { checkedMessages, replies };
}
