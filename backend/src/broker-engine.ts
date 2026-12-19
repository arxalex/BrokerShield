import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  BreachDetail,
  BreachScanRun,
  BrokerScanResult,
  CatalogEntry,
  DataBrokerRow,
  FamilyMemberRow,
  ProtectionStepItem,
  ProtectionStepTemplate,
  RemovalRequestRow,
  SensitiveCategoryMeta,
  SensitiveIdentityPublic,
  SensitiveIdentityStored,
} from './types.js';

export interface JurisdictionSpec {
  law_name: string;
  citation: string;
  statutory_days: number;
  regulator_name: string;
  regulator_url: string;
  id_rule: string;
}

export const JURISDICTIONS: Record<string, JurisdictionSpec> = {
  'US-CA': {
    law_name: 'California Consumer Privacy Act (CCPA / CPRA)',
    citation: 'Cal. Civ. Code § 1798.105 & § 1798.120',
    statutory_days: 45,
    regulator_name: 'California Privacy Protection Agency (CPPA)',
    regulator_url: 'https://cppa.ca.gov/webapplications/complaint',
    id_rule: 'Under 11 CCR § 7060, businesses may not demand government photo ID when existing contact data suffices.',
  },
  EU: {
    law_name: 'General Data Protection Regulation (GDPR)',
    citation: 'Regulation (EU) 2016/679, Articles 17 & 21',
    statutory_days: 30,
    regulator_name: 'EU Supervisory Authority (EDPB Directory)',
    regulator_url: 'https://www.edpb.europa.eu/about-edpb/about-edpb/members_en',
    id_rule: 'Under GDPR Art. 5(1)(c) and Art. 12(6), disproportionate ID copies may not be demanded.',
  },
  UK: {
    law_name: 'UK GDPR & Data Protection Act 2018',
    citation: 'UK GDPR Articles 17 & 21',
    statutory_days: 30,
    regulator_name: "Information Commissioner's Office (ICO)",
    regulator_url: 'https://ico.org.uk/make-a-complaint/data-protection-complaints/',
    id_rule: 'ICO guidance bars disproportionate identity document demands when email verification confirms the requester.',
  },
  'US-TX': {
    law_name: 'Texas Data Privacy and Security Act (TDPSA)',
    citation: 'Tex. Bus. & Com. Code Ch. 541',
    statutory_days: 45,
    regulator_name: 'Texas Attorney General Consumer Protection Division',
    regulator_url: 'https://www.texasattorneygeneral.gov/consumer-protection/file-consumer-complaint',
    id_rule: 'Controllers must use commercially reasonable authentication without demanding excessive new PII.',
  },
  'US-OR': {
    law_name: 'Oregon Consumer Privacy Act (OCPA)',
    citation: 'ORS 646A.570–646A.589',
    statutory_days: 45,
    regulator_name: 'Oregon Department of Justice',
    regulator_url: 'https://www.doj.state.or.us/consumer-protection/',
    id_rule: 'Oregon law bars obstructive verification hurdles for consumer deletion requests.',
  },
  'US-VA': {
    law_name: 'Virginia Consumer Data Protection Act (VCDPA)',
    citation: 'Va. Code Ann. § 59.1-577',
    statutory_days: 45,
    regulator_name: 'Virginia Office of the Attorney General',
    regulator_url: 'https://www.oag.state.va.us/consumer-protection/',
    id_rule: 'Controllers may not require account creation or excessive ID documentation.',
  },
  CA: {
    law_name: 'PIPEDA',
    citation: 'PIPEDA Schedule 1, Principles 4.3 & 4.9',
    statutory_days: 30,
    regulator_name: 'Office of the Privacy Commissioner of Canada (OPC)',
    regulator_url: 'https://www.priv.gc.ca/en/report-a-concern/',
    id_rule: 'Organizations must honor consent withdrawal without unreasonable ID barriers.',
  },
  BR: {
    law_name: 'Lei Geral de Proteção de Dados (LGPD)',
    citation: 'Law No. 13.709/2018, Article 18',
    statutory_days: 15,
    regulator_name: 'ANPD',
    regulator_url: 'https://www.gov.br/anpd/pt-br/canais_atendimento',
    id_rule: 'LGPD Art. 18 guarantees prompt deletion and revocation of consent without abusive friction.',
  },
};

const DEFAULT_BROKERS_FALLBACK: DataBrokerRow[] = [
  { id: 'acxiom', name: 'Acxiom LLC', privacy_email: 'privacy@acxiom.com', opt_out_url: 'https://www.acxiom.com/about-us/privacy/us-privacy-request/', search_url_template: null, category: 'Consumer Marketing', registries: ['CA CPPA', 'TX Registry', 'OR Registry', 'VT Registry'], supports_email_opt_out: true, typical_difficulty: 'Medium', notes: '' },
  { id: 'lexisnexis', name: 'LexisNexis Risk Solutions', privacy_email: 'privacy.information.mgr@lexisnexisrisk.com', opt_out_url: 'https://optout.lexisnexis.com/', search_url_template: null, category: 'Risk & Background', registries: ['CA CPPA', 'TX Registry', 'OR Registry', 'VT Registry'], supports_email_opt_out: true, typical_difficulty: 'High', notes: '' },
  { id: 'spokeo', name: 'Spokeo Inc.', privacy_email: 'privacy@spokeo.com', opt_out_url: 'https://www.spokeo.com/optout', search_url_template: 'https://www.spokeo.com/{first}-{last}', category: 'People Search', registries: ['CA CPPA', 'TX Registry', 'OR Registry', 'VT Registry'], supports_email_opt_out: true, typical_difficulty: 'Low', notes: '' },
  { id: 'whitepages', name: 'Whitepages Inc.', privacy_email: 'privacy@whitepages.com', opt_out_url: 'https://www.whitepages.com/suppression-requests', search_url_template: 'https://www.whitepages.com/name/{first}-{last}', category: 'People Search', registries: ['CA CPPA', 'TX Registry', 'OR Registry', 'VT Registry'], supports_email_opt_out: true, typical_difficulty: 'Medium', notes: '' },
  { id: 'beenverified', name: 'BeenVerified (The Control Group)', privacy_email: 'privacy@beenverified.com', opt_out_url: 'https://www.beenverified.com/app/optout/search', search_url_template: 'https://www.beenverified.com/people/{first}-{last}/', category: 'People Search', registries: ['CA CPPA', 'TX Registry', 'OR Registry', 'VT Registry'], supports_email_opt_out: true, typical_difficulty: 'Low', notes: '' },
  { id: 'intelius', name: 'PeopleConnect / Intelius', privacy_email: 'privacy@peopleconnect.us', opt_out_url: 'https://suppression.peopleconnect.us/', search_url_template: 'https://www.intelius.com/people-search/{first}-{last}/', category: 'People Search', registries: ['CA CPPA', 'TX Registry', 'OR Registry', 'VT Registry'], supports_email_opt_out: true, typical_difficulty: 'Medium', notes: '' },
  { id: 'epsilon', name: 'Epsilon Data Management', privacy_email: 'optout@epsilon.com', opt_out_url: 'https://legal.epsilon.com/us/consumer-privacy-request', search_url_template: null, category: 'Consumer Marketing', registries: ['CA CPPA', 'TX Registry', 'OR Registry', 'VT Registry'], supports_email_opt_out: true, typical_difficulty: 'Low', notes: '' },
  { id: 'liveramp', name: 'LiveRamp Holdings', privacy_email: 'privacy@liveramp.com', opt_out_url: 'https://yourrights.liveramp.com/home', search_url_template: null, category: 'Identity Graph', registries: ['CA CPPA', 'TX Registry', 'OR Registry', 'VT Registry'], supports_email_opt_out: true, typical_difficulty: 'Low', notes: '' },
  { id: 'zoominfo', name: 'ZoomInfo Technologies', privacy_email: 'privacy@zoominfo.com', opt_out_url: 'https://privacyrequest.zoominfo.com/remove/verify', search_url_template: 'https://www.zoominfo.com/p/{first}-{last}', category: 'B2B Intelligence', registries: ['CA CPPA', 'TX Registry', 'OR Registry', 'VT Registry'], supports_email_opt_out: true, typical_difficulty: 'Medium', notes: '' },
  { id: 'radaris', name: 'Radaris America', privacy_email: 'privacy@radaris.com', opt_out_url: 'https://radaris.com/control/privacy', search_url_template: 'https://radaris.com/p/{first}/{last}/', category: 'People Search', registries: ['CA CPPA', 'VT Registry'], supports_email_opt_out: true, typical_difficulty: 'High', notes: '' },
];

export function loadDefaultBrokers(): DataBrokerRow[] {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(here, 'brokers.json'),
    path.resolve(here, '..', '..', 'brokers.json'),
  ];
  for (const catalogPath of candidates) {
    if (!fs.existsSync(catalogPath)) continue;
    try {
      const raw = JSON.parse(fs.readFileSync(catalogPath, 'utf8')) as unknown;
      const items = Array.isArray(raw)
        ? raw
        : raw && typeof raw === 'object' && Array.isArray((raw as { brokers?: unknown }).brokers)
          ? (raw as { brokers: unknown[] }).brokers
          : [];
      const normalized: DataBrokerRow[] = [];
      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        const id = String(rec.id || '').trim();
        const name = String(rec.name || '').trim();
        const email = String(rec.privacyEmail || '').trim().toLowerCase();
        const optUrl = String(rec.optOutUrl || '').trim();
        if (!id || !name || !email.includes('@') || !optUrl) continue;
        normalized.push({
          id,
          name,
          privacy_email: email,
          opt_out_url: optUrl,
          search_url_template: typeof rec.searchUrlTemplate === 'string' && rec.searchUrlTemplate.trim() ? rec.searchUrlTemplate.trim() : null,
          category: String(rec.category || 'People Search'),
          registries: Array.isArray(rec.registries) ? rec.registries.map((r) => String(r)) : [],
          supports_email_opt_out: rec.supportsEmailOptOut !== false,
          typical_difficulty: String(rec.typicalDifficulty || 'Medium'),
          notes: String(rec.notes || '').slice(0, 400),
        });
      }
      if (normalized.length > 0) return normalized;
    } catch {
      // fall through
    }
  }
  return DEFAULT_BROKERS_FALLBACK;
}

export function generateReferenceId(memberId: string, brokerId: string): string {
  const now = new Date();
  const digest = crypto
    .createHash('sha256')
    .update(`${memberId}:${brokerId}:${now.getTime()}:${crypto.randomBytes(4).toString('hex')}`)
    .digest('hex')
    .slice(0, 6)
    .toUpperCase();
  return `BS-${now.getUTCFullYear()}-${digest}`;
}

export function computeDeadline(sentAt: Date, jurisdiction: string): Date {
  const spec = JURISDICTIONS[jurisdiction] ?? JURISDICTIONS['US-CA']!;
  return new Date(sentAt.getTime() + spec.statutory_days * 24 * 60 * 60 * 1000);
}

export function buildDeletionLetter(
  member: FamilyMemberRow,
  broker: DataBrokerRow,
  referenceId: string,
): { subject: string; body: string } {
  const spec = JURISDICTIONS[member.jurisdiction] ?? JURISDICTIONS['US-CA']!;
  const location = [member.city, member.region].filter(Boolean).join(', ');
  const locationLine = location ? `\n- Location: ${location}` : '';
  const aliasesLine = member.aliases?.length ? `\n- Previous / Alternate Names: ${member.aliases.join(', ')}` : '';
  const subject = `Formal Data Deletion & Opt-Out Request [${referenceId}] — ${spec.law_name}`;
  const body =
    `To the Privacy Compliance Officer at ${broker.name},\n\n` +
    `Reference Number: ${referenceId}\n` +
    `Applicable Law: ${spec.law_name} (${spec.citation})\n\n` +
    `I am writing to formally exercise my statutory rights to:\n` +
    `1. Delete all personal information you have collected, inferred, purchased, or maintain about me.\n` +
    `2. Opt out permanently from the sale, sharing, and behavioral profiling of my personal data.\n` +
    `3. Retain my record solely on an internal suppression list to prevent re-ingestion.\n\n` +
    `Minimal Identifying Details:\n` +
    `- Full Name: ${member.full_name}\n` +
    `- Email Address: ${member.privacy_email}` +
    `${locationLine}` +
    `${aliasesLine}\n\n` +
    `${spec.id_rule}\n\n` +
    `Please confirm completion quoting Reference Number ${referenceId} within ${spec.statutory_days} days. ` +
    `Unlawful delay will be escalated to the ${spec.regulator_name}.\n\n` +
    `Sincerely,\n${member.full_name}`;
  return { subject, body };
}

export function buildChaseLetter(
  member: FamilyMemberRow,
  broker: DataBrokerRow,
  req: RemovalRequestRow,
  finalNotice: boolean,
): { subject: string; body: string } {
  const spec = JURISDICTIONS[member.jurisdiction] ?? JURISDICTIONS['US-CA']!;
  const sentDate = req.sent_at ? req.sent_at.slice(0, 10) : 'previously';
  if (finalNotice) {
    return {
      subject: `FINAL NOTICE BEFORE REGULATOR COMPLAINT [${req.reference_id}]`,
      body:
        `To the Privacy Officer / General Counsel at ${broker.name},\n\n` +
        `Reference Number: ${req.reference_id} | Original Date: ${sentDate}\n\n` +
        `Your organization has exceeded the statutory ${spec.statutory_days}-day window under ${spec.citation}.\n` +
        `If written confirmation of deletion is not received within 7 days, the full audit trail will be submitted ` +
        `to the ${spec.regulator_name} (${spec.regulator_url}).\n\n` +
        `Sincerely,\n${member.full_name}`,
    };
  }
  return {
    subject: `Follow-Up: Pending Data Deletion Request [${req.reference_id}]`,
    body:
      `To the Privacy Team at ${broker.name},\n\n` +
      `Following up on deletion request ${req.reference_id} submitted on ${sentDate} under ${spec.citation}.\n` +
      `Please reply with written confirmation of deletion and suppression.\n\n` +
      `Sincerely,\n${member.full_name}`,
  };
}

export function classifyBrokerReply(
  replyText: string,
  member: FamilyMemberRow,
  broker: DataBrokerRow,
  referenceId: string,
): {
  excuseType: string;
  label: string;
  plainExplanation: string;
  recommendedStatus: string;
  extractedTicketId: string | null;
  rebuttalSubject: string;
  rebuttalBody: string;
  regulatorName: string;
  regulatorUrl: string;
} {
  const spec = JURISDICTIONS[member.jurisdiction] ?? JURISDICTIONS['US-CA']!;
  const norm = replyText.toLowerCase();
  const ticketMatch = replyText.match(
    /(?:ticket|case|request|reference|ref|confirmation)\s*(?:number|no\.?|id|#)?\s*[:#-]?\s*([A-Z0-9]{2,}(?:-[A-Z0-9]{2,})+|[A-Z0-9]{5,})/i,
  );
  const ticketId = ticketMatch?.[1] ?? null;

  let excuseType = 'needs_manual_review';
  let label = 'Needs Manual Review';
  let status = 'rebuttal_needed';
  let explanation = 'Response did not match standard templates; manual statutory follow-up recommended.';
  let rebuttal = `Please confirm written deletion and suppression for Reference ${referenceId} under ${spec.citation}.`;

  if (/(has been (deleted|removed|suppressed|erased|completed)|completed your (deletion|opt-out|removal)|permanently suppressed)/.test(norm)) {
    excuseType = 'compliance_confirmed';
    label = 'Compliance Confirmed';
    status = 'confirmed_removed';
    explanation = 'Broker confirmed personal data deletion and suppression.';
    rebuttal = `Thank you for confirming deletion under Reference ${referenceId}.`;
  } else if (/(government[- ]issued|photo id|driver'?s license|passport|utility bill|upload (a copy|your id))/.test(norm)) {
    excuseType = 'id_verification_stall';
    label = 'Unnecessary ID Demand';
    status = 'rebuttal_needed';
    explanation = 'Stall tactic requesting disproportionate government photo ID.';
    rebuttal =
      `To ${broker.name} Privacy Team (Ref: ${referenceId}),\n\n` +
      `${spec.id_rule} You are already corresponding with the exact email address (${member.privacy_email}) ` +
      `subject to deletion. Complete suppression immediately under ${spec.citation} or confirm refusal in writing ` +
      `for submission to ${spec.regulator_name}.\n\nSincerely,\n${member.full_name}`;
  } else if (/(online portal|web ?form|visit our website|cannot process (requests )?(by|via) email)/.test(norm)) {
    excuseType = 'web_form_deflection';
    label = 'Web Form Deflection';
    status = 'rebuttal_needed';
    explanation = 'Attempting to deflect written email requests onto a third-party web portal.';
    rebuttal =
      `To ${broker.name} Privacy Team (Ref: ${referenceId}),\n\n` +
      `Under ${spec.law_name} (${spec.citation}), consumers may submit valid written requests directly to your ` +
      `designated privacy address (${broker.privacy_email}) without creating portal accounts.\n\nSincerely,\n${member.full_name}`;
  } else if (/(legitimate interest|public record|exempt|fcra|glba|decline your request|unable to delete)/.test(norm)) {
    excuseType = 'legitimate_interest_refusal';
    label = 'Exemption / Refusal Claim';
    status = 'rebuttal_needed';
    explanation = 'Broker is citing an exemption to refuse erasure.';
    rebuttal =
      `To ${broker.name} Privacy Team (Ref: ${referenceId}),\n\n` +
      `I contest this blanket refusal under ${spec.citation}. Delete and suppress all non-exempt commercial marketing ` +
      `records immediately and cite the specific statutory clause for any retained subset.\n\nSincerely,\n${member.full_name}`;
  } else if (/(could not locate|no records? found|unable to find|not in our database)/.test(norm)) {
    excuseType = 'no_record_found';
    label = 'No Record Claimed';
    status = 'rebuttal_needed';
    explanation = 'Broker claims no profile was found; request permanent suppression entry anyway.';
    rebuttal =
      `To ${broker.name} Privacy Team (Ref: ${referenceId}),\n\n` +
      `Please confirm that ${member.full_name} (${member.privacy_email}) has been added to your permanent suppression ` +
      `list to prevent future upstream re-ingestion.\n\nSincerely,\n${member.full_name}`;
  } else if (/(we have received|thank you for contacting|auto-?reply|ticket|in queue)/.test(norm)) {
    excuseType = 'auto_acknowledgement';
    label = 'Acknowledgement Received';
    status = 'acknowledged';
    explanation = 'Intake acknowledgement logged; statutory clock continues.';
    rebuttal = `Acknowledged receipt of Reference ${referenceId}. Please confirm deletion within ${spec.statutory_days} days.`;
  }

  return {
    excuseType,
    label,
    plainExplanation: explanation,
    recommendedStatus: status,
    extractedTicketId: ticketId,
    rebuttalSubject: `Re: Formal Data Deletion Request [${referenceId}] — Statutory Rebuttal`,
    rebuttalBody: rebuttal,
    regulatorName: spec.regulator_name,
    regulatorUrl: spec.regulator_url,
  };
}

function slugify(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
}

function isPrivateIp(addr: string): boolean {
  const ipVer = net.isIP(addr);
  if (ipVer === 4) {
    const parts = addr.split('.').map((p) => Number(p));
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b !== undefined && b >= 64 && b <= 127) return true;
    if (a !== undefined && a >= 224) return true;
    return false;
  }
  if (ipVer === 6) {
    const lower = addr.toLowerCase();
    if (lower === '::1' || lower === '::' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:')) {
      return true;
    }
    if (lower.startsWith('::ffff:')) {
      return isPrivateIp(lower.slice(7));
    }
    return false;
  }
  return true;
}

export async function isPublicHostname(hostname: string): Promise<boolean> {
  const h = (hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !h ||
    h === 'localhost' ||
    h === 'metadata' ||
    h === 'metadata.google.internal' ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h.endsWith('.localhost')
  ) {
    return false;
  }
  if (net.isIP(h)) {
    return !isPrivateIp(h);
  }
  if (!h.includes('.')) return false;
  try {
    const records = await dns.lookup(h, { all: true });
    if (records.length === 0) return false;
    return records.every((rec) => !isPrivateIp(rec.address));
  } catch {
    return false;
  }
}

export function buildBrokerLookupUrl(broker: DataBrokerRow, member: FamilyMemberRow): string | null {
  const template = (broker.search_url_template || '').trim();
  if (!template) return null;
  const parts = member.full_name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return null;
  const first = slugify(parts[0]!);
  const last = slugify(parts.length > 1 ? parts[parts.length - 1]! : parts[0]!);
  const full = slugify(member.full_name);
  const city = slugify(member.city || '');
  const url = template
    .replaceAll('{first}', encodeURIComponent(first))
    .replaceAll('{last}', encodeURIComponent(last))
    .replaceAll('{full}', encodeURIComponent(full))
    .replaceAll('{city}', encodeURIComponent(city));
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    return url;
  } catch {
    return null;
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function scanBrokerLive(broker: DataBrokerRow, member: FamilyMemberRow): Promise<BrokerScanResult> {
  const checkedAt = new Date().toISOString();
  const lookupUrl = buildBrokerLookupUrl(broker, member);
  if (!lookupUrl) {
    return {
      brokerId: broker.id,
      brokerName: broker.name,
      category: broker.category,
      status: 'private_broker',
      checkedUrl: broker.opt_out_url,
      httpStatus: null,
      pageTitle: '',
      matchedFields: [],
      matchCount: 0,
      snippets: [],
      note: 'Private registry broker (no public lookup directory). Submit statutory deletion request.',
      checkedAt,
    };
  }

  let currentUrl = lookupUrl;
  let httpStatus: number | null = null;
  let bodyText = '';

  try {
    for (let redirects = 0; redirects < 4; redirects += 1) {
      const parsed = new URL(currentUrl);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !(await isPublicHostname(parsed.hostname))) {
        return {
          brokerId: broker.id,
          brokerName: broker.name,
          category: broker.category,
          status: 'error',
          checkedUrl: lookupUrl,
          httpStatus: null,
          pageTitle: '',
          matchedFields: [],
          matchCount: 0,
          snippets: [],
          note: 'Blocked unsafe lookup host.',
          checkedAt,
        };
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const resp = await fetch(currentUrl, {
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
          },
        });
        httpStatus = resp.status;
        if (resp.status >= 300 && resp.status < 400) {
          const location = resp.headers.get('location');
          if (!location) break;
          currentUrl = new URL(location, currentUrl).toString();
          continue;
        }
        bodyText = (await resp.text()).slice(0, 262_144);
        break;
      } finally {
        clearTimeout(timer);
      }
    }
  } catch {
    return {
      brokerId: broker.id,
      brokerName: broker.name,
      category: broker.category,
      status: 'error',
      checkedUrl: lookupUrl,
      httpStatus: null,
      pageTitle: '',
      matchedFields: [],
      matchCount: 0,
      snippets: [],
      note: 'Network lookup failed or timed out. Open link to inspect manually.',
      checkedAt,
    };
  }

  const titleMatch = bodyText.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1]!).trim().slice(0, 180) : '';
  const metaMatch = bodyText.match(
    /<meta[^>]+(?:name|property)=["'](?:description|og:description)["'][^>]+content=["']([^"']+)["']/i,
  );
  const metaDesc = metaMatch ? decodeHtmlEntities(metaMatch[1]!).trim().slice(0, 320) : '';
  const metaCombined = [title, metaDesc].filter(Boolean).join(' — ');
  const cleaned = bodyText.replace(/<(head|title|script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  const plain = decodeHtmlEntities(cleaned.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  const lowerAll = `${title} ${metaDesc} ${plain}`.toLowerCase();

  if (
    httpStatus === 403 ||
    httpStatus === 429 ||
    httpStatus === 503 ||
    /(just a moment|cloudflare|captcha|perimeterx|datadome|access denied|bot protection)/.test(lowerAll)
  ) {
    return {
      brokerId: broker.id,
      brokerName: broker.name,
      category: broker.category,
      status: 'manual_check',
      checkedUrl: lookupUrl,
      httpStatus,
      pageTitle: title,
      matchedFields: [],
      matchCount: 0,
      snippets: [],
      note: `Blocked by bot protection (HTTP ${httpStatus ?? 'n/a'}). Open link to verify manually.`,
      checkedAt,
    };
  }

  if (httpStatus === 404) {
    return {
      brokerId: broker.id,
      brokerName: broker.name,
      category: broker.category,
      status: 'not_found',
      checkedUrl: lookupUrl,
      httpStatus: 404,
      pageTitle: title,
      matchedFields: [],
      matchCount: 0,
      snippets: [],
      note: 'No public listing page returned (HTTP 404).',
      checkedAt,
    };
  }

  const terms = [member.full_name, ...(member.aliases || [])].map((t) => t.trim()).filter((t) => t.length >= 3);
  const snippets: string[] = [];
  let matches = 0;
  for (const term of terms) {
    const regex = new RegExp(escapeRegex(term), 'gi');
    let m: RegExpExecArray | null;
    while ((m = regex.exec(plain)) !== null) {
      matches += 1;
      if (snippets.length < 3) {
        const start = Math.max(0, m.index - 55);
        const end = Math.min(plain.length, m.index + m[0].length + 160);
        const snip = plain.slice(start, end).trim();
        if (!snippets.includes(snip)) snippets.push(snip);
      }
      if (matches >= 50) break;
    }
  }

  const metaHasName = terms.some((t) => metaCombined.toLowerCase().includes(t.toLowerCase()));
  const countMatch = metaHasName
    ? metaCombined.match(/\b([1-9][0-9,]{0,7})\s+(?:matches|results|records|profiles|people)\b/i)
    : null;
  const reportedCount = countMatch ? parseInt(countMatch[1]!.replaceAll(',', ''), 10) : 0;

  if (matches > 0 || reportedCount > 0) {
    const fields = ['Name'];
    const ctx = [metaCombined, ...snippets].join(' ').toLowerCase();
    if (member.city && lowerAll.includes(member.city.toLowerCase())) fields.push('City');
    if (/\b(age\s*\d{2}|\d{2}\s*years?\s*old|ages?)\b/.test(ctx)) fields.push('Age');
    if (/(\(\d{3}\)\s*\d{3}-\d{4}|\b\d{3}-\d{3}-\d{4}\b|\bphone\b)/.test(ctx)) fields.push('Phone');
    if (/\b(address|addresses|lives?\s+in|street|current\s+address)\b/.test(ctx)) fields.push('Address');
    if (/\b(relatives?|related\s+to|associates?)\b/.test(ctx)) fields.push('Relatives');
    if (/\b(email|email\s*address)\b/.test(ctx)) fields.push('Email');
    if (/\b(works?\s+at|employer|company|job\s+title)\b/.test(ctx)) fields.push('Employer');
    const finalCount = Math.max(matches, reportedCount);
    const finalSnippets = snippets.length > 0 ? snippets : [title, metaDesc].filter(Boolean);
    return {
      brokerId: broker.id,
      brokerName: broker.name,
      category: broker.category,
      status: 'found',
      checkedUrl: lookupUrl,
      httpStatus,
      pageTitle: title,
      matchedFields: fields,
      matchCount: finalCount,
      snippets: finalSnippets,
      note: `Found ${finalCount.toLocaleString('en-US')} match(es) on public broker page.`,
      checkedAt,
    };
  }

  return {
    brokerId: broker.id,
    brokerName: broker.name,
    category: broker.category,
    status: plain.length < 180 ? 'manual_check' : 'not_found',
    checkedUrl: lookupUrl,
    httpStatus,
    pageTitle: title,
    matchedFields: [],
    matchCount: 0,
    snippets: [],
    note: plain.length < 180 ? 'Page requires JavaScript rendering.' : 'No exact name match found in public page HTML.',
    checkedAt,
  };
}

// --- Sensitive Identity Vault (Zero-Plaintext Tokens) ---

export function maskSensitiveValue(raw: string, kind: 'ssn' | 'passport' | 'govId' | 'generic' = 'generic'): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (kind === 'ssn') {
    const digits = trimmed.replace(/\D/g, '');
    const last4 = digits.length >= 4 ? digits.slice(-4) : trimmed.slice(-4);
    return `•••-••-${last4}`;
  }
  const clean = trimmed.replace(/\s+/g, '');
  if (clean.length <= 4) return '•'.repeat(clean.length);
  return `${'•'.repeat(Math.min(6, clean.length - 4))}${clean.slice(-4)}`;
}

export function createMaskedToken(
  raw: string,
  kind: 'ssn' | 'passport' | 'govId',
): { masked: string; salt: string; hash: string; updatedAt: string } | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  const canonical =
    kind === 'ssn'
      ? trimmed.replace(/\D/g, '')
      : trimmed.replace(/\s+/g, '').toUpperCase();
  if (canonical.length < 4) {
    throw new Error(`Enter at least 4 characters for ${kind}.`);
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.createHash('sha256').update(`${salt}:${canonical}`, 'utf8').digest('hex');
  return {
    masked: maskSensitiveValue(trimmed, kind),
    salt,
    hash,
    updatedAt: new Date().toISOString(),
  };
}

export function sanitizeSensitiveIdentity(profile: SensitiveIdentityStored | null | undefined): SensitiveIdentityPublic {
  if (!profile || typeof profile !== 'object') return {};
  const out: SensitiveIdentityPublic = {};
  if (typeof profile.dateOfBirth === 'string' && profile.dateOfBirth.trim()) {
    out.dateOfBirth = profile.dateOfBirth.trim().slice(0, 200);
  }
  if (typeof profile.streetAddress === 'string' && profile.streetAddress.trim()) {
    out.streetAddress = profile.streetAddress.trim().slice(0, 200);
  }
  if (typeof profile.postalCode === 'string' && profile.postalCode.trim()) {
    out.postalCode = profile.postalCode.trim().slice(0, 200);
  }
  if (Array.isArray(profile.phones)) {
    out.phones = profile.phones.map((v) => String(v).trim().slice(0, 64)).filter(Boolean).slice(0, 10);
  }
  if (Array.isArray(profile.ips)) {
    out.ips = profile.ips.map((v) => String(v).trim().slice(0, 64)).filter(Boolean).slice(0, 10);
  }
  for (const key of ['ssn', 'passport', 'govId'] as const) {
    const tok = profile[key];
    if (tok && typeof tok === 'object' && tok.masked) {
      out[key] = {
        masked: String(tok.masked),
        updatedAt: String(tok.updatedAt || ''),
      };
    }
  }
  return out;
}

// --- Data Breach Intelligence ---

export const SENSITIVE_DATA_CATEGORIES: SensitiveCategoryMeta[] = [
  { id: 'ssn', label: 'SSN & Tax IDs', shortLabel: 'SSN / Tax ID', description: 'Social Security numbers, tax IDs, and national identification numbers' },
  { id: 'passport_id', label: 'Passports & Gov IDs', shortLabel: 'Passport / ID', description: "Passport numbers, driver's licenses, and government-issued IDs" },
  { id: 'dob', label: 'Dates of Birth', shortLabel: 'DOB', description: 'Full or partial dates of birth, birth years, and ages' },
  { id: 'address', label: 'Physical Addresses', shortLabel: 'Address', description: 'Home street addresses, postal codes, and geographic locations' },
  { id: 'phone', label: 'Phone Numbers', shortLabel: 'Phone', description: 'Mobile numbers, landlines, and SMS contact records' },
  { id: 'financial', label: 'Financial & Cards', shortLabel: 'Financial', description: 'Credit cards, bank account numbers, IBANs, and credit profiles' },
  { id: 'credentials', label: 'Passwords & Stealers', shortLabel: 'Credentials', description: 'Passwords, security questions, browser sessions, and infostealer logs' },
  { id: 'medical', label: 'Medical & Health', shortLabel: 'Medical', description: 'Personal health data, insurance policies, and medical records' },
];

const SENSITIVE_PATTERNS: Array<[string, RegExp]> = [
  ['ssn', /\b(social security|ssn|tax ?id|tin|sin\b|national insurance|national id)/i],
  ['passport_id', /\b(passport|driver'?s? licen[cs]e|government[- ]issued id|state id|nationalities|identity card|id card|id photo|citizenship)/i],
  ['dob', /\b(dates? of birth|partial dates? of birth|places? of birth|birth ?date|dob\b|ages?\b)/i],
  ['address', /\b(physical address|home address|mailing address|street address|postal code|zip code|geographic location|cities|states\b)/i],
  ['phone', /\b(phone number|mobile number|telephone|sms\b|partial phone)/i],
  ['financial', /\b(credit card|debit card|bank account|iban|routing number|cvv|financial|payment histor|credit status|income|tax return|cryptocurrency)/i],
  ['credentials', /\b(password|security question|auth token|session|credential|autofill|pin\b|private key|mnemonic)/i],
  ['medical', /\b(health data|health insurance|medical|patient|prescription|diagnosis|biometric|dna\b)/i],
];

const LEAKCHECK_FIELD_MAP: Record<string, string> = {
  email: 'Email addresses',
  password: 'Passwords',
  username: 'Usernames',
  name: 'Names',
  first_name: 'First names',
  last_name: 'Last names',
  middle_name: 'Middle names',
  profile_name: 'Profile names',
  phone: 'Phone numbers',
  mobile: 'Phone numbers',
  address: 'Physical addresses',
  street: 'Physical addresses',
  city: 'Cities',
  state: 'States',
  country: 'Countries',
  zip: 'Postal codes',
  ip: 'IP addresses',
  ip1: 'IP addresses',
  ip2: 'IP addresses',
  dob: 'Dates of birth',
  birth_date: 'Dates of birth',
  birthdate: 'Dates of birth',
  ssn: 'Social security numbers',
  tax_id: 'Tax IDs',
  national_id: 'Government issued IDs',
  passport: 'Passport numbers',
  drivers_license: "Driver's licenses",
  driver_license: "Driver's licenses",
  credit_card: 'Credit cards',
  bank_account: 'Bank account numbers',
  iban: 'Bank account numbers',
  health: 'Personal health data',
  medical: 'Personal health data',
  gender: 'Genders',
  company_name: 'Employers',
  origin: 'Account metadata',
  id: 'Account IDs',
};

export const PROTECTION_STEP_TEMPLATES: ProtectionStepTemplate[] = [
  { id: 'freeze-equifax', title: 'Freeze Equifax Credit Report', summary: 'Blocks new credit accounts from being opened using an exposed SSN, DOB, or address.', category: 'ssn', actionUrl: 'https://www.equifax.com/personal/credit-report-services/credit-freeze/', actionLabel: 'Equifax Freeze' },
  { id: 'freeze-experian', title: 'Freeze Experian Credit Report', summary: 'Prevents unauthorized lenders from pulling your Experian credit file.', category: 'ssn', actionUrl: 'https://www.experian.com/freeze/center.html', actionLabel: 'Experian Freeze' },
  { id: 'freeze-transunion', title: 'Freeze TransUnion Credit Report', summary: 'Completes the primary three-bureau credit freeze against identity theft.', category: 'ssn', actionUrl: 'https://www.transunion.com/credit-freeze', actionLabel: 'TransUnion Freeze' },
  { id: 'freeze-innovis-chex', title: 'Freeze ChexSystems & Innovis', summary: 'Stops fraudulent checking accounts and secondary credit inquiries.', category: 'financial', actionUrl: 'https://www.chexsystems.com/security-freeze/place-freeze', actionLabel: 'ChexSystems Freeze' },
  { id: 'irs-ip-pin', title: 'Request an IRS Identity Protection PIN', summary: 'Six-digit annual IRS PIN preventing fraudulent tax filings with leaked SSN or DOB.', category: 'dob', actionUrl: 'https://www.irs.gov/identity-theft-fraud-scams/get-an-identity-protection-pin', actionLabel: 'Get IRS IP PIN' },
  { id: 'ssa-everify-lock', title: 'Lock Social Security & E-Verify Profile', summary: 'Create mySocialSecurity and enable E-Verify Self Lock to prevent employment fraud.', category: 'ssn', actionUrl: 'https://www.e-verify.gov/employees/employee-self-services/mye-verify/self-lock', actionLabel: 'E-Verify Self Lock' },
  { id: 'ftc-id-theft', title: 'Report Compromised Passport / Gov ID', summary: 'Generate an official FTC Identity Theft recovery plan and check State Dept / DMV alerts.', category: 'passport_id', actionUrl: 'https://www.identitytheft.gov/', actionLabel: 'IdentityTheft.gov' },
  { id: 'usps-informed-delivery', title: 'Enable USPS Informed Delivery & Mail Lock', summary: 'Prevents unauthorized change-of-address hijacking when physical addresses leak.', category: 'address', actionUrl: 'https://www.usps.com/manage/informed-delivery.htm', actionLabel: 'USPS Informed Delivery' },
  { id: 'carrier-sim-lock', title: 'Enable Carrier SIM-Swap PIN & Port-Out Lock', summary: 'Protects SMS 2FA accounts from number porting attacks when phone numbers leak.', category: 'phone', actionUrl: 'https://www.fcc.gov/consumers/guides/protect-yourself-against-sim-swapping-and-port-out-scams', actionLabel: 'FCC SIM Guide' },
  { id: 'rotate-passwords-sessions', title: 'Rotate Reused Passwords & Revoke Active Sessions', summary: 'Switch compromised accounts to unique password-manager credentials and app-based 2FA.', category: 'credentials', actionUrl: 'https://haveibeenpwned.com/Passwords', actionLabel: 'Verify Passwords' },
  { id: 'medical-eob-audit', title: 'Audit Medical Explanation of Benefits (EOB)', summary: 'Review health insurance statements for unfamiliar claims if medical records were exposed.', category: 'medical', actionUrl: 'https://consumer.ftc.gov/articles/what-know-about-medical-identity-theft', actionLabel: 'FTC Medical Guide' },
];

export function detectBreachQueryType(rawQuery: string): 'email' | 'ip' | 'phone' | 'name' | 'alias' {
  const trimmed = (rawQuery || '').trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return 'email';
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(trimmed)) {
    if (trimmed.split('.').every((part) => Number(part) >= 0 && Number(part) <= 255)) return 'ip';
  }
  const digits = trimmed.replace(/[\s().+-]/g, '');
  if (/^\d{7,15}$/.test(digits) && /^[+\d(\s][\d\s().-]{6,}$/.test(trimmed)) return 'phone';
  if (/\s+/.test(trimmed)) return 'name';
  return 'alias';
}

export function normalizeIdentifierForLeakSearch(rawQuery: string, queryType: string): string {
  const trimmed = (rawQuery || '').trim();
  if (queryType === 'email') return trimmed.toLowerCase();
  if (queryType === 'phone') return trimmed.replace(/\D/g, '');
  if (queryType === 'ip') return trimmed;
  return trimmed.toLowerCase().replace(/\s+/g, '').replace(/[^a-z0-9._-]/g, '');
}

export function classifyExposedDataCategories(exposedData: string[]): string[] {
  const found = new Set<string>();
  for (const raw of exposedData) {
    const label = String(raw || '').trim();
    if (!label) continue;
    for (const [catId, pattern] of SENSITIVE_PATTERNS) {
      if (pattern.test(label)) found.add(catId);
    }
  }
  return SENSITIVE_DATA_CATEGORIES.filter((c) => found.has(c.id)).map((c) => c.id);
}

export function stripCatalogHtml(raw: string): string {
  return decodeHtmlEntities(String(raw || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

export function parseHibpCatalogResponse(raw: unknown): CatalogEntry[] {
  if (!Array.isArray(raw)) return [];
  const entries: CatalogEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const name = String(rec.Name || '').trim();
    if (!name) continue;
    const title = String(rec.Title || '').trim() || name;
    const domain = String(rec.Domain || '').trim();
    const breachDate = String(rec.BreachDate || '').trim();
    const breachYear = breachDate.length >= 4 ? breachDate.slice(0, 4) : 'Unknown';
    const pwnCount = typeof rec.PwnCount === 'number' ? Math.max(0, Math.floor(rec.PwnCount)) : 0;
    const description = stripCatalogHtml(String(rec.Description || '')).slice(0, 500);
    const dataClasses = Array.isArray(rec.DataClasses)
      ? rec.DataClasses.map((d) => String(d).trim()).filter(Boolean)
      : [];
    entries.push({
      name,
      title,
      domain,
      breachDate,
      breachYear,
      pwnCount,
      description,
      dataClasses,
      categories: classifyExposedDataCategories(dataClasses),
      isVerified: Boolean(rec.IsVerified),
      isSensitive: Boolean(rec.IsSensitive),
    });
  }
  entries.sort((a, b) => {
    if (a.breachDate !== b.breachDate) return b.breachDate.localeCompare(a.breachDate);
    if (a.pwnCount !== b.pwnCount) return b.pwnCount - a.pwnCount;
    return b.title.localeCompare(a.title);
  });
  return entries;
}

export function parseXonCatalogResponse(raw: unknown): CatalogEntry[] {
  if (!raw || typeof raw !== 'object') return [];
  const items = (raw as { exposedBreaches?: unknown }).exposedBreaches;
  if (!Array.isArray(items)) return [];
  const entries: CatalogEntry[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const name = String(rec.breachID || '').trim();
    if (!name) continue;
    const rawDate = String(rec.breachedDate || '').trim().slice(0, 10);
    const pwnCount = typeof rec.exposedRecords === 'number' ? Math.max(0, Math.floor(rec.exposedRecords)) : 0;
    const dataClasses = Array.isArray(rec.exposedData)
      ? rec.exposedData.map((d) => String(d).trim()).filter(Boolean)
      : [];
    entries.push({
      name,
      title: name,
      domain: String(rec.domain || '').trim(),
      breachDate: rawDate,
      breachYear: rawDate.length >= 4 ? rawDate.slice(0, 4) : 'Unknown',
      pwnCount,
      description: stripCatalogHtml(String(rec.exposureDescription || '')).slice(0, 500),
      dataClasses,
      categories: classifyExposedDataCategories(dataClasses),
      isVerified: Boolean(rec.verified),
      isSensitive: false,
    });
  }
  entries.sort((a, b) => {
    if (a.breachDate !== b.breachDate) return b.breachDate.localeCompare(a.breachDate);
    if (a.pwnCount !== b.pwnCount) return b.pwnCount - a.pwnCount;
    return b.title.localeCompare(a.title);
  });
  return entries;
}

function formatLeakCheckField(raw: string): string {
  const key = String(raw || '').trim().toLowerCase();
  const mapped = LEAKCHECK_FIELD_MAP[key];
  if (mapped) return mapped;
  const spaced = key.replace(/_/g, ' ');
  return spaced ? spaced[0]!.toUpperCase() + spaced.slice(1) : '';
}

export function parseXposedOrNotResponse(
  email: string,
  raw: unknown,
  checkedAt?: string,
  memberId: string | null = null,
): BreachScanRun {
  const normEmail = email.trim().toLowerCase();
  const ts = checkedAt || new Date().toISOString();
  const empty: BreachScanRun = {
    query: normEmail,
    queryType: 'email',
    email: normEmail,
    memberId,
    checkedAt: ts,
    breachCount: 0,
    pasteCount: 0,
    stealerCount: 0,
    riskLabel: 'Clean',
    riskScore: 0,
    exposedDataClasses: [],
    sourcesChecked: ['XposedOrNot'],
    breaches: [],
  };
  if (!raw || typeof raw !== 'object') return empty;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.Error === 'string') return empty;

  const exposedObj = obj.ExposedBreaches && typeof obj.ExposedBreaches === 'object' ? (obj.ExposedBreaches as Record<string, unknown>) : {};
  const detailsList = Array.isArray(exposedObj.breaches_details) ? exposedObj.breaches_details : [];

  const dataClasses = new Set<string>();
  const breaches: BreachDetail[] = [];
  const seenExact = new Set<string>();
  const seenCounts = new Map<string, number>();

  for (const item of detailsList) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawName = String(rec.breach || '').trim();
    if (!rawName) continue;
    const domain = String(rec.domain || '').trim();
    const industry = String(rec.industry || '').trim() || 'General';
    const breachYear = String(rec.xposed_date || '').trim() || 'Unknown';
    const exactKey = `${rawName.toLowerCase()}::${breachYear.toLowerCase()}::${domain.toLowerCase()}`;
    if (seenExact.has(exactKey)) continue;
    seenExact.add(exactKey);
    const prev = seenCounts.get(rawName.toLowerCase()) ?? 0;
    seenCounts.set(rawName.toLowerCase(), prev + 1);
    const name = prev === 0 ? rawName : `${rawName} (${breachYear !== 'Unknown' ? breachYear : prev + 1})`;
    const exposedRecords = typeof rec.xposed_records === 'number' ? Math.max(0, Math.floor(rec.xposed_records)) : 0;
    const rawData = String(rec.xposed_data || '')
      .split(/[;,]/)
      .map((s) => s.trim())
      .filter(Boolean);
    rawData.forEach((d) => dataClasses.add(d));
    breaches.push({
      name,
      domain,
      industry,
      breachYear,
      exposedRecords,
      exposedData: rawData,
      passwordRisk: String(rec.password_risk || '').trim() || 'unknown',
      verified: String(rec.verified || '').toLowerCase() === 'yes' || rec.verified === true,
      details: stripCatalogHtml(String(rec.details || '')).slice(0, 800),
      references: String(rec.references || '').trim().slice(0, 300),
      source: 'XposedOrNot',
    });
  }

  breaches.sort((a, b) => {
    if (a.breachYear !== b.breachYear) return b.breachYear.localeCompare(a.breachYear);
    return b.name.localeCompare(a.name);
  });

  const pasteObj = obj.PastesSummary && typeof obj.PastesSummary === 'object' ? (obj.PastesSummary as Record<string, unknown>) : {};
  const pasteCount = typeof pasteObj.cnt === 'number' ? Math.max(0, Math.floor(pasteObj.cnt)) : 0;

  const metrics = obj.BreachMetrics && typeof obj.BreachMetrics === 'object' ? (obj.BreachMetrics as Record<string, unknown>) : {};
  const riskList = Array.isArray(metrics.risk) ? metrics.risk : [];
  const risk0 = riskList[0] && typeof riskList[0] === 'object' ? (riskList[0] as Record<string, unknown>) : {};
  let riskScore = typeof risk0.risk_score === 'number'
    ? Math.max(0, Math.min(100, Math.round(risk0.risk_score)))
    : breaches.length === 0
      ? 0
      : Math.min(100, breaches.length * 18);

  const rawLabel = String(risk0.risk_label || '').trim().toLowerCase();
  let riskLabel = 'Low';
  if (breaches.length === 0 && pasteCount === 0) {
    riskLabel = 'Clean';
    riskScore = 0;
  } else if (rawLabel === 'critical' || riskScore >= 80) {
    riskLabel = 'Critical';
  } else if (rawLabel === 'high' || riskScore >= 55) {
    riskLabel = 'High';
  } else if (rawLabel === 'medium' || riskScore >= 25) {
    riskLabel = 'Medium';
  }

  return {
    query: normEmail,
    queryType: 'email',
    email: normEmail,
    memberId,
    checkedAt: ts,
    breachCount: breaches.length,
    pasteCount,
    stealerCount: 0,
    riskLabel,
    riskScore,
    exposedDataClasses: Array.from(dataClasses).sort(),
    sourcesChecked: ['XposedOrNot'],
    breaches,
  };
}

export function parseLeakCheckResponse(
  query: string,
  queryType: string,
  raw: unknown,
): { breaches: BreachDetail[]; exposedDataClasses: string[] } {
  if (!raw || typeof raw !== 'object') return { breaches: [], exposedDataClasses: [] };
  const obj = raw as Record<string, unknown>;
  if (obj.success !== true) return { breaches: [], exposedDataClasses: [] };
  const fields = Array.from(
    new Set(
      (Array.isArray(obj.fields) ? obj.fields : [])
        .filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
        .map(formatLeakCheckField)
        .filter(Boolean),
    ),
  ).sort();

  const breaches: BreachDetail[] = [];
  const seen = new Set<string>();
  for (const src of Array.isArray(obj.sources) ? obj.sources : []) {
    if (!src || typeof src !== 'object') continue;
    const rec = src as Record<string, unknown>;
    const rawName = String(rec.name || '').trim();
    if (!rawName) continue;
    const rawDate = String(rec.date || '').trim();
    const ym = rawDate.match(/\d{4}/);
    const breachYear = ym ? ym[0]! : rawDate || 'Unknown';
    const key = `${rawName.toLowerCase()}::${breachYear}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const domain = /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(rawName) ? rawName.toLowerCase() : '';
    breaches.push({
      name: rawName,
      domain,
      industry: 'Breach Index',
      breachYear,
      exposedRecords: 0,
      exposedData: fields.slice(0, 8),
      passwordRisk: fields.includes('Passwords') ? 'exposed' : 'unknown',
      verified: true,
      details: `Matched ${queryType} "${query}" in the LeakCheck public breach corpus (${rawDate || 'date unspecified'}).`,
      references: '',
      source: 'LeakCheck',
    });
  }
  return { breaches, exposedDataClasses: fields };
}

export function parseHudsonRockResponse(
  query: string,
  queryType: string,
  raw: unknown,
): { breaches: BreachDetail[]; stealerCount: number } {
  if (!raw || typeof raw !== 'object') return { breaches: [], stealerCount: 0 };
  const stealers = (raw as { stealers?: unknown }).stealers;
  if (!Array.isArray(stealers) || stealers.length === 0) return { breaches: [], stealerCount: 0 };
  const breaches: BreachDetail[] = [];
  for (const [idx, item] of stealers.slice(0, 15).entries()) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const dateComp = String(rec.date_compromised || '').trim();
    const ym = dateComp.match(/\d{4}/);
    const breachYear = ym ? ym[0]! : 'Recent';
    const malware = String(rec.malware_path || '').trim() ? 'Infostealer Log' : 'Infostealer Exposure';
    const osName = String(rec.operating_system || '').trim();
    const label = stealers.length === 1 ? `Hudson Rock ${malware}` : `Hudson Rock ${malware} #${idx + 1}`;
    const details =
      `Identifier (${queryType}: ${query}) appeared in an infostealer log` +
      `${dateComp ? ` recorded on ${dateComp.slice(0, 10)}` : ''}` +
      `${osName ? ` (${osName})` : ''}. Rotate passwords and revoke active sessions immediately.`;
    breaches.push({
      name: label,
      domain: '',
      industry: 'Infostealer Malware',
      breachYear,
      exposedRecords: 1,
      exposedData: ['Credentials', 'Browser Sessions', 'Autofill Data'],
      passwordRisk: 'plaintext',
      verified: true,
      details,
      references: '',
      source: 'Hudson Rock',
    });
  }
  return { breaches, stealerCount: stealers.length };
}

export function mergeBreachScanRuns(params: {
  query: string;
  queryType: string;
  memberId: string | null;
  xposed?: BreachScanRun | null;
  leakCheck?: { breaches: BreachDetail[]; exposedDataClasses: string[] } | null;
  hudsonRock?: { breaches: BreachDetail[]; stealerCount: number } | null;
  sourcesChecked?: string[];
  checkedAt?: string;
}): BreachScanRun {
  const cleanQuery = params.query.trim();
  const normKey = params.queryType === 'email' ? cleanQuery.toLowerCase() : cleanQuery;
  const combined: BreachDetail[] = [];
  const seenKeys = new Set<string>();
  const dataClasses = new Set<string>();

  const add = (b: BreachDetail) => {
    const base = b.name.toLowerCase().replace(/\.[a-z]{2,}$/, '').replace(/[^a-z0-9]/g, '');
    if (base && seenKeys.has(base)) return;
    if (base) seenKeys.add(base);
    combined.push(b);
    b.exposedData.forEach((d) => dataClasses.add(d));
  };

  if (params.xposed) {
    params.xposed.breaches.forEach(add);
    params.xposed.exposedDataClasses.forEach((d) => dataClasses.add(d));
  }
  if (params.hudsonRock) {
    params.hudsonRock.breaches.forEach(add);
  }
  if (params.leakCheck) {
    params.leakCheck.breaches.forEach(add);
    params.leakCheck.exposedDataClasses.forEach((d) => dataClasses.add(d));
  }

  combined.sort((a, b) => {
    const ah = a.source === 'Hudson Rock' ? 1 : 0;
    const bh = b.source === 'Hudson Rock' ? 1 : 0;
    if (ah !== bh) return bh - ah;
    if (a.breachYear !== b.breachYear) return b.breachYear.localeCompare(a.breachYear);
    return b.name.localeCompare(a.name);
  });

  const pasteCount = params.xposed?.pasteCount ?? 0;
  const stealerCount = params.hudsonRock?.stealerCount ?? 0;
  let riskScore = params.xposed?.riskScore ?? 0;

  if (stealerCount > 0) {
    riskScore = Math.max(riskScore, 95);
  } else if (combined.length > 0 && riskScore === 0) {
    riskScore = Math.min(100, combined.length * 16 + (dataClasses.has('Passwords') ? 25 : 0));
  }

  let riskLabel = 'Low';
  if (combined.length === 0 && pasteCount === 0 && stealerCount === 0) {
    riskLabel = 'Clean';
    riskScore = 0;
  } else if (stealerCount > 0 || riskScore >= 80) {
    riskLabel = 'Critical';
  } else if (riskScore >= 55) {
    riskLabel = 'High';
  } else if (riskScore >= 25) {
    riskLabel = 'Medium';
  }

  return {
    query: normKey,
    queryType: params.queryType,
    email: normKey,
    memberId: params.memberId,
    checkedAt: params.checkedAt || new Date().toISOString(),
    breachCount: combined.length,
    pasteCount,
    stealerCount,
    riskLabel,
    riskScore,
    exposedDataClasses: Array.from(dataClasses).sort(),
    sourcesChecked: [...(params.sourcesChecked || [])],
    breaches: combined,
  };
}

export function buildProtectionPlan(
  categoryCounts: Record<string, number>,
  completedStepIds: string[],
  _sensitiveProfile?: SensitiveIdentityPublic,
): ProtectionStepItem[] {
  const completed = new Set(completedStepIds);
  const steps: ProtectionStepItem[] = PROTECTION_STEP_TEMPLATES.map((tpl) => {
    let triggered = categoryCounts[tpl.category] ?? 0;
    if (
      tpl.category === 'ssn' &&
      triggered === 0 &&
      (categoryCounts.dob ?? 0) > 0 &&
      (categoryCounts.address ?? 0) > 0
    ) {
      triggered = Math.min(categoryCounts.dob ?? 0, categoryCounts.address ?? 0);
    }
    return {
      ...tpl,
      priority: triggered > 0 ? 'High' : 'Recommended',
      triggeredByCount: triggered,
      completed: completed.has(tpl.id),
    };
  });

  steps.sort((a, b) => {
    const ac = a.completed ? 1 : 0;
    const bc = b.completed ? 1 : 0;
    if (ac !== bc) return ac - bc;
    const at = a.triggeredByCount > 0 ? 0 : 1;
    const bt = b.triggeredByCount > 0 ? 0 : 1;
    if (at !== bt) return at - bt;
    return b.triggeredByCount - a.triggeredByCount;
  });

  return steps;
}
