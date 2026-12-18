import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DATA_BROKERS_CATALOG,
  JURISDICTIONS,
  buildContainerDnsRecords,
  calculateStatutoryDeadline,
  classifyBrokerReply,
  generateChaseLetter,
  generateDeletionLetter,
  generateReferenceId,
  isRequestQuietOrOverdue,
  validateEmailSettings,
} from './brokerEngine';
import type { EmailSettings, FamilyMember, RemovalRequest } from '../types/homelab';

const sampleMember: FamilyMember = {
  id: 'mem-1',
  fullName: 'Alex Rivera',
  relationship: 'Primary',
  privacyEmail: 'alex.privacy@rivera-lab.net',
  jurisdiction: 'US-CA',
  city: 'San Diego',
  region: 'CA',
  aliases: ['Alexander Rivera'],
  createdAt: '2026-10-01T10:00:00.000Z',
};

const sampleBroker = DATA_BROKERS_CATALOG[0];

test('generateDeletionLetter cites jurisdiction statute and includes minimal details', () => {
  const ref = generateReferenceId(sampleMember.id, sampleBroker.id, new Date('2026-11-01T00:00:00Z'));
  assert.match(ref, /^BS-2026-[A-Z0-9]{6}$/);

  const letter = generateDeletionLetter(sampleMember, sampleBroker, ref);
  assert.ok(letter.subject.includes(ref));
  assert.ok(letter.subject.includes('CCPA'));
  assert.ok(letter.body.includes(JURISDICTIONS['US-CA'].citation));
  assert.ok(letter.body.includes('Alex Rivera'));
  assert.ok(letter.body.includes('Alexander Rivera'));
  assert.ok(letter.body.includes('45-day'));
});

test('classifyBrokerReply detects ID verification stall and drafts statutory rebuttal', () => {
  const result = classifyBrokerReply(
    'Please upload a copy of your government-issued photo ID or driver license. Ticket #ACX-99214.',
    sampleMember,
    sampleBroker,
    'BS-2026-ABC123',
  );
  assert.equal(result.excuseType, 'id_verification_stall');
  assert.equal(result.recommendedStatus, 'rebuttal_needed');
  assert.equal(result.extractedTicketId, 'ACX-99214');
  assert.ok(result.rebuttalBody.includes('11 CCR § 7060'));
});

test('classifyBrokerReply detects compliance confirmation', () => {
  const result = classifyBrokerReply(
    'We have completed your deletion request and your personal information has been permanently suppressed.',
    sampleMember,
    sampleBroker,
    'BS-2026-ABC123',
  );
  assert.equal(result.excuseType, 'compliance_confirmed');
  assert.equal(result.recommendedStatus, 'confirmed_removed');
});

test('classifyBrokerReply detects web form deflection and exemption refusals', () => {
  const webDeflect = classifyBrokerReply(
    'We cannot process requests by email. Please visit our online portal web form.',
    sampleMember,
    sampleBroker,
    'BS-2026-WEB001',
  );
  assert.equal(webDeflect.excuseType, 'web_form_deflection');

  const refusal = classifyBrokerReply(
    'We decline your request because this data is maintained under public record and GLBA exemptions.',
    sampleMember,
    sampleBroker,
    'BS-2026-REF001',
  );
  assert.equal(refusal.excuseType, 'legitimate_interest_refusal');
});

test('isRequestQuietOrOverdue flags quiet (14+ days) and overdue (past deadline) requests accurately', () => {
  const sentAt = '2026-10-01T00:00:00.000Z';
  const deadlineAt = calculateStatutoryDeadline(sentAt, 'US-CA');
  const req: RemovalRequest = {
    id: 'req-1',
    referenceId: 'BS-2026-Q00001',
    memberId: sampleMember.id,
    brokerId: sampleBroker.id,
    status: 'sent',
    sentAt,
    lastActivityAt: sentAt,
    deadlineAt,
    followUpCount: 0,
    brokerTicketId: null,
    lastExcuseType: null,
    correspondence: [],
  };

  // Day 20: quiet, not yet overdue
  const day20 = isRequestQuietOrOverdue(req, new Date('2026-10-21T00:00:00.000Z'));
  assert.equal(day20.isQuiet, true);
  assert.equal(day20.isOverdue, false);

  // Day 50: past 45-day deadline -> overdue
  const day50 = isRequestQuietOrOverdue(req, new Date('2026-11-20T00:00:00.000Z'));
  assert.equal(day50.isOverdue, true);

  const finalNotice = generateChaseLetter(sampleMember, sampleBroker, req, true);
  assert.ok(finalNotice.subject.includes('FINAL NOTICE'));
  assert.ok(finalNotice.body.includes(JURISDICTIONS['US-CA'].regulatorUrl));
});

test('validateEmailSettings enforces ports, domains, and generates container DNS records', () => {
  const invalidErrors = validateEmailSettings({
    mode: 'container_mailserver',
    providerKey: 'custom',
    smtpHost: 'mailserver',
    smtpPort: 99999,
    smtpSecurity: 'STARTTLS',
    smtpUsername: '',
    imapHost: 'mailserver',
    imapPort: 993,
    imapSecurity: 'SSL_TLS',
    imapFolder: 'INBOX',
    imapPollMinutes: 15,
    imapUseBodyPeek: true,
    batchDelaySeconds: 15,
    dailySendLimit: 40,
    containerDomain: 'bad domain',
    containerHostname: 'mail.home.net',
    containerDkimSelector: 'mail',
    containerEnableSpfDkim: true,
    containerEnableImap: true,
  });
  assert.ok(invalidErrors.length >= 2);

  const validSettings: EmailSettings = {
    mode: 'container_mailserver',
    providerKey: 'custom',
    smtpHost: 'mailserver',
    smtpPort: 587,
    smtpSecurity: 'STARTTLS',
    smtpUsername: 'privacy@rivera-lab.net',
    hasPassword: true,
    imapHost: 'mailserver',
    imapPort: 993,
    imapSecurity: 'SSL_TLS',
    imapFolder: 'INBOX',
    imapPollMinutes: 15,
    imapUseBodyPeek: true,
    batchDelaySeconds: 15,
    dailySendLimit: 40,
    containerDomain: 'rivera-lab.net',
    containerHostname: 'mail.rivera-lab.net',
    containerDkimSelector: 'bs2026',
    containerEnableSpfDkim: true,
    containerEnableImap: true,
    lastVerifiedAt: null,
  };
  const validErrors = validateEmailSettings(validSettings);
  assert.equal(validErrors.length, 0);

  const dns = buildContainerDnsRecords(validSettings);
  assert.equal(dns.length, 4);
  assert.ok(dns.some((r) => r.type === 'MX' && r.value.includes('mail.rivera-lab.net')));
  assert.ok(dns.some((r) => r.host === 'bs2026._domainkey.rivera-lab.net'));
});
