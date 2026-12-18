import type {
  DataBroker,
  EmailProviderKey,
  EmailSettings,
  EmailSettingsInput,
  ExcuseAnalysisResult,
  ExcuseType,
  FamilyMember,
  JurisdictionCode,
  JurisdictionSpec,
  RemovalRequest,
  RemovalStatus,
} from '../types/homelab';

export const JURISDICTIONS: Record<JurisdictionCode, JurisdictionSpec> = {
  'US-CA': {
    code: 'US-CA',
    label: 'California (CCPA / CPRA)',
    lawName: 'California Consumer Privacy Act (CCPA / CPRA)',
    citation: 'Cal. Civ. Code § 1798.105 & § 1798.120',
    statutoryDays: 45,
    regulatorName: 'California Privacy Protection Agency (CPPA)',
    regulatorUrl: 'https://cppa.ca.gov/webapplications/complaint',
    idRuleSummary:
      'Under 11 CCR § 7060, businesses may not demand government ID when existing contact data is sufficient to verify a deletion request.',
  },
  EU: {
    code: 'EU',
    label: 'European Union (GDPR)',
    lawName: 'General Data Protection Regulation (GDPR)',
    citation: 'Regulation (EU) 2016/679, Articles 17 & 21',
    statutoryDays: 30,
    regulatorName: 'EU Supervisory Authority (EDPB Directory)',
    regulatorUrl: 'https://www.edpb.europa.eu/about-edpb/about-edpb/members_en',
    idRuleSummary:
      'Under GDPR Art. 5(1)(c) data minimization and Art. 12(6), additional identity documents may only be requested when reasonable doubts exist.',
  },
  UK: {
    code: 'UK',
    label: 'United Kingdom (UK GDPR)',
    lawName: 'UK General Data Protection Regulation & DPA 2018',
    citation: 'UK GDPR Articles 17 & 21',
    statutoryDays: 30,
    regulatorName: "Information Commissioner's Office (ICO)",
    regulatorUrl: 'https://ico.org.uk/make-a-complaint/data-protection-complaints/',
    idRuleSummary:
      'ICO guidance prohibits demanding disproportionate ID copies where email ownership confirms the data subject.',
  },
  'US-TX': {
    code: 'US-TX',
    label: 'Texas (TDPSA)',
    lawName: 'Texas Data Privacy and Security Act (TDPSA)',
    citation: 'Tex. Bus. & Com. Code Ch. 541',
    statutoryDays: 45,
    regulatorName: 'Texas Attorney General Consumer Protection Division',
    regulatorUrl: 'https://www.texasattorneygeneral.gov/consumer-protection/file-consumer-complaint',
    idRuleSummary:
      'Controllers must authenticate requests using commercially reasonable efforts without collecting excessive new personal data.',
  },
  'US-OR': {
    code: 'US-OR',
    label: 'Oregon (OCPA)',
    lawName: 'Oregon Consumer Privacy Act (OCPA)',
    citation: 'ORS 646A.570–646A.589',
    statutoryDays: 45,
    regulatorName: 'Oregon Department of Justice',
    regulatorUrl: 'https://www.doj.state.or.us/consumer-protection/',
    idRuleSummary:
      'Oregon law requires commercially reasonable verification and bars obstructive verification hurdles.',
  },
  'US-VA': {
    code: 'US-VA',
    label: 'Virginia (VCDPA)',
    lawName: 'Virginia Consumer Data Protection Act (VCDPA)',
    citation: 'Va. Code Ann. § 59.1-577',
    statutoryDays: 45,
    regulatorName: 'Virginia Office of the Attorney General',
    regulatorUrl: 'https://www.oag.state.va.us/consumer-protection/',
    idRuleSummary:
      'Controllers may not require consumers to create an account or submit excessive sensitive documentation to exercise deletion rights.',
  },
  CA: {
    code: 'CA',
    label: 'Canada (PIPEDA)',
    lawName: 'Personal Information Protection and Electronic Documents Act (PIPEDA)',
    citation: 'PIPEDA Schedule 1, Principles 4.3 & 4.9',
    statutoryDays: 30,
    regulatorName: 'Office of the Privacy Commissioner of Canada (OPC)',
    regulatorUrl: 'https://www.priv.gc.ca/en/report-a-concern/',
    idRuleSummary:
      'Organizations must honor consent withdrawal without imposing unreasonable identity documentation barriers.',
  },
  BR: {
    code: 'BR',
    label: 'Brazil (LGPD)',
    lawName: 'Lei Geral de Proteção de Dados (LGPD)',
    citation: 'Law No. 13.709/2018, Article 18',
    statutoryDays: 15,
    regulatorName: 'Autoridade Nacional de Proteção de Dados (ANPD)',
    regulatorUrl: 'https://www.gov.br/anpd/pt-br/canais_atendimento',
    idRuleSummary:
      'Article 18 grants data subjects prompt deletion and revocation of consent without abusive verification friction.',
  },
};

export const EMAIL_PROVIDER_PRESETS: Record<
  EmailProviderKey,
  {
    label: string;
    smtpHost: string;
    smtpPort: number;
    smtpSecurity: 'STARTTLS' | 'SSL_TLS' | 'NONE';
    imapHost: string;
    imapPort: number;
    imapSecurity: 'SSL_TLS' | 'STARTTLS' | 'NONE';
    hint: string;
  }
> = {
  gmail: {
    label: 'Gmail (App Password)',
    smtpHost: 'smtp.gmail.com',
    smtpPort: 587,
    smtpSecurity: 'STARTTLS',
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    imapSecurity: 'SSL_TLS',
    hint: 'Use a dedicated privacy Gmail account with 2FA enabled and a 16-character App Password.',
  },
  fastmail: {
    label: 'Fastmail',
    smtpHost: 'smtp.fastmail.com',
    smtpPort: 465,
    smtpSecurity: 'SSL_TLS',
    imapHost: 'imap.fastmail.com',
    imapPort: 993,
    imapSecurity: 'SSL_TLS',
    hint: 'Supports masked email aliases per family member and dedicated app passwords for SMTP/IMAP.',
  },
  proton_bridge: {
    label: 'Proton Mail Bridge (LAN / Host)',
    smtpHost: 'host.docker.internal',
    smtpPort: 1025,
    smtpSecurity: 'STARTTLS',
    imapHost: 'host.docker.internal',
    imapPort: 1143,
    imapSecurity: 'STARTTLS',
    hint: 'Connects to Proton Mail Bridge running on the home lab host over the local bridge network.',
  },
  outlook: {
    label: 'Outlook / Microsoft 365',
    smtpHost: 'smtp.office365.com',
    smtpPort: 587,
    smtpSecurity: 'STARTTLS',
    imapHost: 'outlook.office365.com',
    imapPort: 993,
    imapSecurity: 'SSL_TLS',
    hint: 'Requires authenticated SMTP enabled on the mailbox.',
  },
  zoho: {
    label: 'Zoho Mail',
    smtpHost: 'smtp.zoho.com',
    smtpPort: 465,
    smtpSecurity: 'SSL_TLS',
    imapHost: 'imap.zoho.com',
    imapPort: 993,
    imapSecurity: 'SSL_TLS',
    hint: 'Use your Zoho region SMTP host (smtp.zoho.eu for EU accounts) and an App-Specific Password.',
  },
  custom: {
    label: 'Custom SMTP / IMAP Provider',
    smtpHost: 'mail.example.org',
    smtpPort: 587,
    smtpSecurity: 'STARTTLS',
    imapHost: 'mail.example.org',
    imapPort: 993,
    imapSecurity: 'SSL_TLS',
    hint: 'Enter any standard RFC 5321 SMTP and RFC 9051 IMAP server credentials.',
  },
};

export const DATA_BROKERS_CATALOG: DataBroker[] = [
  {
    id: 'acxiom',
    name: 'Acxiom LLC',
    privacyEmail: 'privacy@acxiom.com',
    optOutUrl: 'https://www.acxiom.com/about-us/privacy/us-privacy-request/',
    category: 'Consumer Marketing',
    registries: ['CA CPPA', 'TX Registry', 'OR Registry', 'VT Registry'],
    supportsEmailOptOut: true,
    typicalDifficulty: 'Medium',
    notes: 'Major household & demographic marketing compiler; regularly acknowledges emailed statutory requests.',
  },
  {
    id: 'lexisnexis',
    name: 'LexisNexis Risk Solutions',
    privacyEmail: 'privacy.information.mgr@lexisnexisrisk.com',
    optOutUrl: 'https://optout.lexisnexis.com/',
    category: 'Risk & Background',
    registries: ['CA CPPA', 'TX Registry', 'OR Registry', 'VT Registry'],
    supportsEmailOptOut: true,
    typicalDifficulty: 'High',
    notes: 'Frequently claims GLBA/FCRA exemptions; requires firm statutory rebuttal for non-exempt marketing files.',
  },
  {
    id: 'spokeo',
    name: 'Spokeo Inc.',
    privacyEmail: 'privacy@spokeo.com',
    optOutUrl: 'https://www.spokeo.com/optout',
    category: 'People Search',
    registries: ['CA CPPA', 'TX Registry', 'OR Registry', 'VT Registry'],
    supportsEmailOptOut: true,
    typicalDifficulty: 'Low',
    notes: 'People search aggregator; responds reliably to CCPA/GDPR deletion emails with confirmation numbers.',
  },
  {
    id: 'whitepages',
    name: 'Whitepages Inc.',
    privacyEmail: 'privacy@whitepages.com',
    optOutUrl: 'https://www.whitepages.com/suppression-requests',
    category: 'People Search',
    registries: ['CA CPPA', 'TX Registry', 'OR Registry', 'VT Registry'],
    supportsEmailOptOut: true,
    typicalDifficulty: 'Medium',
    notes: 'Often deflects to web portal; email requests referencing CPPA registration trigger manual suppression.',
  },
  {
    id: 'beenverified',
    name: 'BeenVerified (The Control Group)',
    privacyEmail: 'privacy@beenverified.com',
    optOutUrl: 'https://www.beenverified.com/app/optout/search',
    category: 'People Search',
    registries: ['CA CPPA', 'TX Registry', 'OR Registry', 'VT Registry'],
    supportsEmailOptOut: true,
    typicalDifficulty: 'Low',
    notes: 'Covers sister brands including NeighborWho, NumberGuru, and PeopleSmart.',
  },
  {
    id: 'intelius',
    name: 'PeopleConnect / Intelius',
    privacyEmail: 'privacy@peopleconnect.us',
    optOutUrl: 'https://suppression.peopleconnect.us/',
    category: 'People Search',
    registries: ['CA CPPA', 'TX Registry', 'OR Registry', 'VT Registry'],
    supportsEmailOptOut: true,
    typicalDifficulty: 'Medium',
    notes: 'Umbrella suppression applies across Intelius, TruthFinder, Instant Checkmate, and US Search.',
  },
  {
    id: 'epsilon',
    name: 'Epsilon Data Management',
    privacyEmail: 'optout@epsilon.com',
    optOutUrl: 'https://legal.epsilon.com/us/consumer-privacy-request',
    category: 'Consumer Marketing',
    registries: ['CA CPPA', 'TX Registry', 'OR Registry', 'VT Registry'],
    supportsEmailOptOut: true,
    typicalDifficulty: 'Low',
    notes: 'Processes email-based do-not-sell and deletion notices within 15–30 days.',
  },
  {
    id: 'oracle-advertising',
    name: 'Oracle Data Cloud (BlueKai)',
    privacyEmail: 'privacy_ww@oracle.com',
    optOutUrl: 'https://www.oracle.com/legal/privacy/privacy-choices.html',
    category: 'Identity Graph',
    registries: ['CA CPPA', 'OR Registry', 'VT Registry'],
    supportsEmailOptOut: true,
    typicalDifficulty: 'Medium',
    notes: 'Ad-tech audience profiles and offline-to-online identity graphs.',
  },
  {
    id: 'liveramp',
    name: 'LiveRamp Holdings',
    privacyEmail: 'privacy@liveramp.com',
    optOutUrl: 'https://yourrights.liveramp.com/home',
    category: 'Identity Graph',
    registries: ['CA CPPA', 'TX Registry', 'OR Registry', 'VT Registry'],
    supportsEmailOptOut: true,
    typicalDifficulty: 'Low',
    notes: 'Major identity resolution spine (RampID); honors email opt-out notices promptly.',
  },
  {
    id: 'experian-marketing',
    name: 'Experian Marketing Services',
    privacyEmail: 'consumerprivacy@experian.com',
    optOutUrl: 'https://www.experian.com/privacy/your-privacy-choices',
    category: 'Consumer Marketing',
    registries: ['CA CPPA', 'TX Registry', 'OR Registry', 'VT Registry'],
    supportsEmailOptOut: true,
    typicalDifficulty: 'High',
    notes: 'Separates marketing data broker division from FCRA credit bureau files.',
  },
  {
    id: 'zoominfo',
    name: 'ZoomInfo Technologies',
    privacyEmail: 'privacy@zoominfo.com',
    optOutUrl: 'https://privacyrequest.zoominfo.com/remove/verify',
    category: 'B2B Intelligence',
    registries: ['CA CPPA', 'TX Registry', 'OR Registry', 'VT Registry'],
    supportsEmailOptOut: true,
    typicalDifficulty: 'Medium',
    notes: 'Work email, direct dial, and employment history directory.',
  },
  {
    id: 'radaris',
    name: 'Radaris America',
    privacyEmail: 'privacy@radaris.com',
    optOutUrl: 'https://radaris.com/control/privacy',
    category: 'People Search',
    registries: ['CA CPPA', 'VT Registry'],
    supportsEmailOptOut: true,
    typicalDifficulty: 'High',
    notes: 'Known for slow replies and re-listing; benefits strongly from automated 45-day follow-up chasing.',
  },
  {
    id: 'corelogic',
    name: 'CoreLogic Solutions',
    privacyEmail: 'privacy@corelogic.com',
    optOutUrl: 'https://www.corelogic.com/privacy-center/',
    category: 'Risk & Background',
    registries: ['CA CPPA', 'TX Registry', 'OR Registry'],
    supportsEmailOptOut: true,
    typicalDifficulty: 'Medium',
    notes: 'Property, rental, and consumer attribute intelligence.',
  },
  {
    id: 'data-axle',
    name: 'Data Axle (InfoUSA)',
    privacyEmail: 'privacy@data-axle.com',
    optOutUrl: 'https://www.data-axle.com/privacy-policy/',
    category: 'Consumer Marketing',
    registries: ['CA CPPA', 'TX Registry', 'OR Registry', 'VT Registry'],
    supportsEmailOptOut: true,
    typicalDifficulty: 'Low',
    notes: 'Consumer and business mailing list compiler.',
  },
  {
    id: 'atdata',
    name: 'AtData (TowerData)',
    privacyEmail: 'privacy@atdata.com',
    optOutUrl: 'https://atdata.com/opt-out/',
    category: 'Identity Graph',
    registries: ['CA CPPA', 'TX Registry', 'OR Registry'],
    supportsEmailOptOut: true,
    typicalDifficulty: 'Low',
    notes: 'Email intelligence and household identity mapping.',
  },
  {
    id: 'infutor',
    name: 'Verisk Marketing Solutions (Infutor)',
    privacyEmail: 'privacy@infutor.com',
    optOutUrl: 'https://www.infutor.com/privacy-request/',
    category: 'Identity Graph',
    registries: ['CA CPPA', 'TX Registry', 'OR Registry', 'VT Registry'],
    supportsEmailOptOut: true,
    typicalDifficulty: 'Medium',
    notes: 'Consumer identity resolution and telephone/address linkage.',
  },
];

export function generateReferenceId(memberId: string, brokerId: string, now = new Date()): string {
  const year = now.getUTCFullYear();
  const seed = `${memberId}:${brokerId}:${now.getTime()}`;
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const suffix = hash.toString(36).toUpperCase().padStart(6, '0').slice(0, 6);
  return `BS-${year}-${suffix}`;
}

export function calculateStatutoryDeadline(sentIso: string, jurisdiction: JurisdictionCode): string {
  const spec = JURISDICTIONS[jurisdiction];
  const date = new Date(sentIso);
  date.setUTCDate(date.getUTCDate() + spec.statutoryDays);
  return date.toISOString();
}

export function getDaysRemaining(deadlineIso: string | null, now = new Date()): number | null {
  if (!deadlineIso) return null;
  const diffMs = new Date(deadlineIso).getTime() - now.getTime();
  return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
}

export function isRequestQuietOrOverdue(request: RemovalRequest, now = new Date()): {
  isOverdue: boolean;
  isQuiet: boolean;
  daysSinceLastActivity: number;
} {
  const terminal: RemovalStatus[] = ['confirmed_removed', 'queued', 'regulator_escalated'];
  const daysSinceLastActivity = Math.max(
    0,
    Math.floor((now.getTime() - new Date(request.lastActivityAt).getTime()) / (1000 * 60 * 60 * 24)),
  );
  if (terminal.includes(request.status)) {
    return { isOverdue: false, isQuiet: false, daysSinceLastActivity };
  }
  const daysRemaining = getDaysRemaining(request.deadlineAt, now);
  const isOverdue = (daysRemaining !== null && daysRemaining < 0) || request.status === 'overdue';
  const isQuiet =
    !isOverdue &&
    (request.status === 'sent' || request.status === 'acknowledged') &&
    daysSinceLastActivity >= 14;
  return { isOverdue, isQuiet, daysSinceLastActivity };
}

export function generateDeletionLetter(
  member: FamilyMember,
  broker: DataBroker,
  referenceId: string,
): { subject: string; body: string } {
  const spec = JURISDICTIONS[member.jurisdiction];
  const locationLine = [member.city, member.region].filter(Boolean).join(', ');
  const aliasLine =
    member.aliases.length > 0 ? `\n- Previous / Alternate Names: ${member.aliases.join(', ')}` : '';

  const subject = `Formal Data Deletion & Opt-Out Request [${referenceId}] — ${spec.lawName}`;

  const body = `To the Privacy Compliance Officer at ${broker.name},

Reference Number: ${referenceId}
Applicable Law: ${spec.lawName} (${spec.citation})

I am writing to formally exercise my statutory rights to:
1. Delete all personal information you have collected, inferred, purchased, or maintain about me.
2. Opt out permanently from the sale, sharing, cross-context behavioral profiling, and disclosure of my personal information.
3. Place my record on your internal suppression list solely as necessary to prevent future re-ingestion or re-listing.

Minimal Identifying Details (provided strictly for record location):
- Full Name: ${member.fullName}
- Email Address: ${member.privacyEmail}${locationLine ? `\n- Location: ${locationLine}` : ''}${aliasLine}

In accordance with data minimization principles, I am not providing government photo identification, full street addresses, or financial identifiers. ${spec.idRuleSummary}

Please confirm completion in writing by replying to this email with Reference Number ${referenceId} within the statutory ${spec.statutoryDays}-day window. Failure to respond or unlawful obstruction will be escalated to the ${spec.regulatorName}.

Sincerely,
${member.fullName}`;

  return { subject, body };
}

export function generateChaseLetter(
  member: FamilyMember,
  broker: DataBroker,
  request: RemovalRequest,
  isFinalNotice: boolean,
): { subject: string; body: string } {
  const spec = JURISDICTIONS[member.jurisdiction];
  const sentDate = request.sentAt ? request.sentAt.slice(0, 10) : 'previously';
  const subject = isFinalNotice
    ? `FINAL NOTICE BEFORE REGULATOR COMPLAINT [${request.referenceId}] — ${spec.lawName}`
    : `Follow-Up: Pending Data Deletion Request [${request.referenceId}]`;

  const body = isFinalNotice
    ? `To the Privacy Officer / General Counsel at ${broker.name},

Reference Number: ${request.referenceId}
Original Request Date: ${sentDate}
Statutory Framework: ${spec.lawName} (${spec.citation})

Your organization has exceeded the statutory ${spec.statutoryDays}-day compliance window to fulfill my data deletion and opt-out request submitted on ${sentDate}.

This serves as my final notice. If I do not receive written confirmation of full deletion and suppression within 7 calendar days, I will submit the complete timestamped correspondence log directly to the ${spec.regulatorName} (${spec.regulatorUrl}).

Data Subject: ${member.fullName} (${member.privacyEmail})

Sincerely,
${member.fullName}`
    : `To the Privacy Compliance Team at ${broker.name},

Reference Number: ${request.referenceId}
Original Request Date: ${sentDate}

I am following up on my formal deletion and opt-out request submitted under the ${spec.lawName} (${spec.citation}). I have not yet received written confirmation that my personal data has been deleted and suppressed.

Please provide a status update or completion confirmation quoting Reference Number ${request.referenceId} ahead of the ${spec.statutoryDays}-day statutory deadline.

Sincerely,
${member.fullName}`;

  return { subject, body };
}

export function extractTicketId(replyText: string): string | null {
  const match = replyText.match(
    /(?:ticket|case|request|reference|ref|confirmation)\s*(?:number|no\.?|id|#)?\s*[:#-]?\s*([A-Z0-9]{2,}(?:-[A-Z0-9]{2,})+|[A-Z0-9]{5,})/i,
  );
  return match ? match[1] : null;
}

export function classifyBrokerReply(
  replyText: string,
  member: FamilyMember,
  broker: DataBroker,
  referenceId: string,
): ExcuseAnalysisResult {
  const normalized = replyText.toLowerCase();
  const spec = JURISDICTIONS[member.jurisdiction];
  const extractedTicketId = extractTicketId(replyText);

  let excuseType: ExcuseType = 'needs_manual_review';
  let label = 'Needs Manual Review';
  let plainExplanation =
    'The broker reply does not match a standard compliance or stall template. Review the message and respond with a direct statutory restatement.';
  let recommendedStatus: RemovalStatus = 'rebuttal_needed';

  if (
    /(has been (deleted|removed|suppressed|erased|completed)|completed your (deletion|opt-out|removal)|successfully (removed|deleted|opted out)|permanently suppressed|erased from our (systems|database))/i.test(
      normalized,
    )
  ) {
    excuseType = 'compliance_confirmed';
    label = 'Compliance Confirmed';
    plainExplanation =
      'The broker explicitly confirmed that your personal data was deleted or placed on a permanent suppression list.';
    recommendedStatus = 'confirmed_removed';
  } else if (
    /(government[- ]issued|photo id|driver'?s license|passport|utility bill|social security|notarized|upload (a copy|your id)|verify your identity with)/i.test(
      normalized,
    )
  ) {
    excuseType = 'id_verification_stall';
    label = 'Unnecessary ID Demand';
    plainExplanation =
      'Classic stall tactic: demanding a government ID scan forces you to hand over more sensitive data than they should ever hold.';
    recommendedStatus = 'rebuttal_needed';
  } else if (
    /(online portal|web ?form|visit our website|submit (your request )?(online|via our form|through our portal)|cannot process (requests )?(by|via) email)/i.test(
      normalized,
    )
  ) {
    excuseType = 'web_form_deflection';
    label = 'Web Form Deflection';
    plainExplanation =
      'The broker is trying to force you off a timestamped email audit trail onto a proprietary web form or third-party portal.';
    recommendedStatus = 'rebuttal_needed';
  } else if (
    /(legitimate interest|public record|exempt|fcra|glba|decline your request|unable to delete|cannot honor|we must retain)/i.test(
      normalized,
    )
  ) {
    excuseType = 'legitimate_interest_refusal';
    label = 'Exemption / Refusal Claim';
    plainExplanation =
      'The broker is asserting a broad exemption (such as public records or legitimate interest) to refuse deletion.';
    recommendedStatus = 'rebuttal_needed';
  } else if (
    /(could not locate|no records? found|unable to find|not in our database|no matching (profile|record))/i.test(
      normalized,
    )
  ) {
    excuseType = 'no_record_found';
    label = 'No Record Claimed';
    plainExplanation =
      'The broker claims they found no matching record. Demand a suppression entry anyway so future data purchases do not re-create a profile.';
    recommendedStatus = 'rebuttal_needed';
  } else if (
    /(we have received|thank you for contacting|auto-?reply|automated response|ticket|assigned to a specialist|in queue)/i.test(
      normalized,
    )
  ) {
    excuseType = 'auto_acknowledgement';
    label = 'Acknowledgement Received';
    plainExplanation =
      'Standard intake receipt. The statutory countdown continues until written confirmation of deletion arrives.';
    recommendedStatus = 'acknowledged';
  }

  const rebuttalSubject = `Re: Formal Data Deletion Request [${referenceId}] — Statutory Rebuttal`;
  const rebuttalBodies: Record<ExcuseType, string> = {
    compliance_confirmed: `Thank you for confirming deletion and suppression under Reference Number ${referenceId}. This confirmation has been logged for compliance records.`,
    id_verification_stall: `To ${broker.name} Privacy Team (Ref: ${referenceId}),

Your demand for government-issued photo identification is unlawful and disproportionate. ${spec.idRuleSummary}

You are already communicating with me directly at the email address subject to this deletion request (${member.privacyEmail}). Please immediately complete deletion and suppression under ${spec.citation} without collecting new sensitive identity documents, or confirm in writing your refusal so I may attach it to a complaint with the ${spec.regulatorName}.

Sincerely,
${member.fullName}`,
    web_form_deflection: `To ${broker.name} Privacy Team (Ref: ${referenceId}),

Under ${spec.lawName} (${spec.citation}), consumers are not required to create accounts or navigate third-party web portals when submitting a valid written request to your designated privacy contact (${broker.privacyEmail}).

Please treat this written correspondence as an active, timestamped statutory request and confirm deletion within the remaining ${spec.statutoryDays}-day compliance period.

Sincerely,
${member.fullName}`,
    legitimate_interest_refusal: `To ${broker.name} Privacy Team (Ref: ${referenceId}),

I formally contest your refusal under ${spec.lawName} (${spec.citation}). Even where narrow statutory exceptions apply to specific regulated records, they do not authorize the continued sale, sharing, or commercial marketing brokerage of my personal profile.

Please: (1) delete and suppress all non-exempt commercial/marketing records immediately, and (2) identify the exact statutory provision justifying any retained subset. Unsubstantiated blanket refusals will be reported to the ${spec.regulatorName}.

Sincerely,
${member.fullName}`,
    no_record_found: `To ${broker.name} Privacy Team (Ref: ${referenceId}),

Thank you for checking your systems. Even if no active profile matched the minimal details provided, please confirm that my name (${member.fullName}) and email (${member.privacyEmail}) have been added to your permanent suppression list so that no future upstream data feed creates a profile for sale or sharing.

Sincerely,
${member.fullName}`,
    auto_acknowledgement: `Thank you for acknowledging receipt of Reference Number ${referenceId}${extractedTicketId ? ` (Ticket ${extractedTicketId})` : ''}. Please ensure written completion is delivered within the ${spec.statutoryDays}-day statutory period.`,
    needs_manual_review: `To ${broker.name} Privacy Team (Ref: ${referenceId}),

Your previous response did not confirm completion of my statutory deletion and opt-out request under ${spec.lawName} (${spec.citation}). Please confirm in writing that all personal information for ${member.fullName} (${member.privacyEmail}) has been deleted and suppressed.

Sincerely,
${member.fullName}`,
  };

  return {
    excuseType,
    label,
    plainExplanation,
    recommendedStatus,
    extractedTicketId,
    rebuttalSubject,
    rebuttalBody: rebuttalBodies[excuseType],
    regulatorName: spec.regulatorName,
    regulatorUrl: spec.regulatorUrl,
  };
}

export function validateEmailSettings(input: EmailSettingsInput): string[] {
  const errors: string[] = [];
  if (!['provider', 'host_server', 'container_mailserver'].includes(input.mode)) {
    errors.push('Select a valid email transport mode.');
  }
  if (!Number.isInteger(input.smtpPort) || input.smtpPort < 1 || input.smtpPort > 65535) {
    errors.push('SMTP port must be a valid TCP port between 1 and 65535.');
  }
  if (!Number.isInteger(input.imapPort) || input.imapPort < 1 || input.imapPort > 65535) {
    errors.push('IMAP port must be a valid TCP port between 1 and 65535.');
  }
  if (input.batchDelaySeconds < 2 || input.batchDelaySeconds > 600) {
    errors.push('Batch send delay must be between 2 and 600 seconds to avoid rate-limiting.');
  }
  if (input.dailySendLimit < 1 || input.dailySendLimit > 500) {
    errors.push('Daily send limit must be between 1 and 500 messages.');
  }

  if (input.mode === 'container_mailserver') {
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(input.containerDomain.trim())) {
      errors.push('Container mail server requires a valid domain (e.g., privacy.yourdomain.net).');
    }
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(input.containerHostname.trim())) {
      errors.push('Container mail hostname must be a valid FQDN (e.g., mail.privacy.yourdomain.net).');
    }
    if (!/^[a-z0-9_-]{2,32}$/i.test(input.containerDkimSelector.trim())) {
      errors.push('DKIM selector must be 2–32 alphanumeric characters.');
    }
  } else {
    if (!input.smtpHost.trim() || /\s/.test(input.smtpHost.trim())) {
      errors.push('SMTP host is required and cannot contain whitespace.');
    }
    if (!input.imapHost.trim() || /\s/.test(input.imapHost.trim())) {
      errors.push('IMAP host is required and cannot contain whitespace.');
    }
    if (input.mode === 'provider' && !input.smtpUsername.trim()) {
      errors.push('SMTP username / mailbox email is required for external email providers.');
    }
  }

  return errors;
}

export interface DnsRecordPreview {
  type: 'MX' | 'TXT';
  host: string;
  value: string;
  purpose: string;
}

export function buildContainerDnsRecords(settings: EmailSettings): DnsRecordPreview[] {
  const domain = settings.containerDomain.trim() || 'privacy.example.net';
  const hostname = settings.containerHostname.trim() || `mail.${domain}`;
  const selector = settings.containerDkimSelector.trim() || 'mail';

  return [
    {
      type: 'MX',
      host: domain,
      value: `10 ${hostname}.`,
      purpose: 'Routes broker opt-out replies directly into your home-lab container mailserver.',
    },
    {
      type: 'TXT',
      host: domain,
      value: `v=spf1 mx a:${hostname} ~all`,
      purpose: 'Authorizes your home-lab IP to send statutory deletion emails.',
    },
    {
      type: 'TXT',
      host: `${selector}._domainkey.${domain}`,
      value: 'v=DKIM1; h=sha256; k=rsa; p=<generated-by-docker-mailserver-setup>',
      purpose: 'Cryptographically signs outbound deletion notices to prevent spam filtering.',
    },
    {
      type: 'TXT',
      host: `_dmarc.${domain}`,
      value: `v=DMARC1; p=quarantine; rua=mailto:postmaster@${domain}`,
      purpose: 'Protects your home-lab privacy domain from spoofing.',
    },
  ];
}
