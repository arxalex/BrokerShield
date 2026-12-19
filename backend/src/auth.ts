import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FamilyMemberRow, MemberRole, SensitiveIdentityPublic } from './types.js';
import { sanitizeSensitiveIdentity } from './broker-engine.js';

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60; // 15 minutes
export const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const REFRESH_COOKIE_NAME = 'bs_refresh';

export interface AccessTokenPayload {
  sub: string;
  role: MemberRole;
  typ: 'access';
  iat: number;
  exp: number;
  jti: string;
}

export interface SessionStore {
  create(userId: string): string;
  getUserId(token: string): string | null;
  revoke(token: string): void;
  clear(): void;
}

export function createInMemorySessionStore(): SessionStore {
  const sessions = new Map<string, { userId: string; expiresAt: number }>();

  return {
    create(userId: string): string {
      const token = crypto.randomBytes(32).toString('hex');
      sessions.set(token, { userId, expiresAt: Date.now() + ACCESS_TOKEN_TTL_SECONDS * 1000 });
      return token;
    },
    getUserId(token: string): string | null {
      const entry = sessions.get(token);
      if (!entry) return null;
      if (entry.expiresAt < Date.now()) {
        sessions.delete(token);
        return null;
      }
      return entry.userId;
    },
    revoke(token: string): void {
      sessions.delete(token);
    },
    clear(): void {
      sessions.clear();
    },
  };
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input: string): Buffer {
  return Buffer.from(input, 'base64url');
}

export function resolveJwtSecret(explicit?: string): string {
  if (explicit && explicit.trim().length >= 16) return explicit.trim();

  const envSecret = (process.env.JWT_SECRET || '').trim();
  if (envSecret.length >= 16) return envSecret;

  const fallbackKey = (process.env.ENCRYPTION_KEY || process.env.FERNET_KEY || '').trim();
  if (fallbackKey.length >= 16) {
    return crypto.createHmac('sha256', fallbackKey).update('brokershield-jwt-v1').digest('hex');
  }

  // Persist a local preview secret so JWTs stay valid across dev server restarts.
  if (!process.env.DATABASE_URL && process.env.NODE_ENV !== 'test') {
    const secretFile = path.resolve(process.cwd(), 'data', '.jwt-secret');
    try {
      if (fs.existsSync(secretFile)) {
        const stored = fs.readFileSync(secretFile, 'utf8').trim();
        if (stored.length >= 32) return stored;
      }
      const generated = crypto.randomBytes(32).toString('hex');
      fs.mkdirSync(path.dirname(secretFile), { recursive: true });
      fs.writeFileSync(secretFile, generated, { encoding: 'utf8', mode: 0o600 });
      return generated;
    } catch {
      // fall through to ephemeral secret
    }
  }

  return crypto.randomBytes(32).toString('hex');
}

export function signAccessJwt(userId: string, role: MemberRole, secret: string, ttlSeconds = ACCESS_TOKEN_TTL_SECONDS): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: userId,
      role,
      typ: 'access',
      iat: nowSec,
      exp: nowSec + ttlSeconds,
      jti: crypto.randomBytes(8).toString('hex'),
    } satisfies AccessTokenPayload),
  );
  const signingInput = `${header}.${payload}`;
  const sig = crypto.createHmac('sha256', secret).update(signingInput).digest('base64url');
  return `${signingInput}.${sig}`;
}

export function verifyAccessJwt(token: string, secret: string): AccessTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  try {
    const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8')) as { alg?: string; typ?: string };
    if (header.alg !== 'HS256' || header.typ !== 'JWT') return null;

    const expectedSig = crypto.createHmac('sha256', secret).update(`${headerB64}.${payloadB64}`).digest();
    const actualSig = base64UrlDecode(sigB64);
    if (actualSig.length !== expectedSig.length || !crypto.timingSafeEqual(actualSig, expectedSig)) {
      return null;
    }

    const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as Partial<AccessTokenPayload>;
    if (payload.typ !== 'access' || typeof payload.sub !== 'string' || !payload.sub) return null;
    if (payload.role !== 'admin' && payload.role !== 'member') return null;
    if (typeof payload.exp !== 'number' || payload.exp <= Math.floor(Date.now() / 1000)) return null;

    return payload as AccessTokenPayload;
  } catch {
    return null;
  }
}

export function createRefreshTokenValue(): string {
  return crypto.randomBytes(48).toString('base64url');
}

export function hashRefreshToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function parseCookieValue(cookieHeader: string | undefined | null, name: string): string | null {
  if (!cookieHeader) return null;
  const prefix = `${name}=`;
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      const value = trimmed.slice(prefix.length).trim();
      return value ? decodeURIComponent(value) : null;
    }
  }
  return null;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const actual = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function extractBearerToken(authorization: string | undefined | null): string | null {
  if (!authorization || !authorization.startsWith('Bearer ')) return null;
  const tok = authorization.slice(7).trim();
  return tok || null;
}

export function serializeMember(m: FamilyMemberRow): {
  id: string;
  role: 'admin' | 'member';
  fullName: string;
  relationship: string;
  privacyEmail: string;
  jurisdiction: string;
  city: string;
  region: string;
  aliases: string[];
  sensitiveIdentity: SensitiveIdentityPublic;
  createdAt: string;
} {
  return {
    id: m.id,
    role: m.role,
    fullName: m.full_name,
    relationship: m.relationship,
    privacyEmail: m.privacy_email,
    jurisdiction: m.jurisdiction,
    city: m.city,
    region: m.region,
    aliases: Array.isArray(m.aliases) ? m.aliases : [],
    sensitiveIdentity: sanitizeSensitiveIdentity(m.sensitive_identity),
    createdAt: m.created_at,
  };
}
