import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.js';
import {
  buildProtectionPlan,
  classifyBrokerReply,
  classifyExposedDataCategories,
  createMaskedToken,
  detectBreachQueryType,
  isPublicHostname,
  loadDefaultBrokers,
  maskSensitiveValue,
  mergeBreachScanRuns,
  normalizeIdentifierForLeakSearch,
  parseHibpCatalogResponse,
  parseHudsonRockResponse,
  parseLeakCheckResponse,
  parseXonCatalogResponse,
  parseXposedOrNotResponse,
  sanitizeSensitiveIdentity,
  stripCatalogHtml,
} from '../src/broker-engine.js';
import { LocalJsonRepository } from '../src/db.js';

test('loads full broker catalog', () => {
  const brokers = loadDefaultBrokers();
  assert.ok(brokers.length >= 50, `Expected >= 50 brokers, got ${brokers.length}`);
  const first = brokers[0]!;
  assert.ok(first.id && first.name && first.privacy_email && first.opt_out_url && first.category);
});

test('sensitive masking and zero-plaintext salted tokens', () => {
  assert.equal(maskSensitiveValue('123-45-6789', 'ssn'), '•••-••-6789');
  assert.equal(maskSensitiveValue('P12345678', 'passport'), '•••••5678');
  const tok = createMaskedToken('123-45-6789', 'ssn');
  assert.ok(tok);
  assert.equal(tok.masked, '•••-••-6789');
  assert.ok(!JSON.stringify(tok).includes('123456789'));
  assert.equal(tok.hash.length, 64);
  assert.equal(tok.salt.length, 32);

  const sanitized = sanitizeSensitiveIdentity({
    dateOfBirth: '1988-04-15',
    ssn: tok,
    phones: ['555-010-2030'],
  });
  assert.ok(sanitized.ssn);
  assert.equal('salt' in sanitized.ssn, false);
  assert.equal('hash' in sanitized.ssn, false);
});

test('detect and normalize breach queries', () => {
  assert.equal(detectBreachQueryType('Alice@Example.com'), 'email');
  assert.equal(detectBreachQueryType('203.0.113.42'), 'ip');
  assert.equal(detectBreachQueryType('+1 (555) 123-4567'), 'phone');
  assert.equal(detectBreachQueryType('Alice Morgan'), 'name');
  assert.equal(detectBreachQueryType('alicem'), 'alias');
  assert.equal(normalizeIdentifierForLeakSearch('Alice@Example.COM', 'email'), 'alice@example.com');
  assert.equal(normalizeIdentifierForLeakSearch('+1 (555) 123-4567', 'phone'), '15551234567');
  assert.equal(normalizeIdentifierForLeakSearch('Alice Morgan', 'name'), 'alicemorgan');
});

test('sensitive category classification', () => {
  const cats = classifyExposedDataCategories([
    'Social security numbers',
    'Passport numbers',
    'Dates of birth',
    'Physical addresses',
    'Passwords',
  ]);
  assert.ok(cats.includes('ssn'));
  assert.ok(cats.includes('passport_id'));
  assert.ok(cats.includes('dob'));
  assert.ok(cats.includes('address'));
  assert.ok(cats.includes('credentials'));
});

test('catalog parsers strip HTML and classify categories', () => {
  assert.equal(stripCatalogHtml("Leak of <a href='x'>users</a> &amp; data"), 'Leak of users & data');
  const hibp = parseHibpCatalogResponse([
    {
      Name: 'TestCorp',
      Title: 'TestCorp',
      Domain: 'testcorp.example',
      BreachDate: '2024-05-01',
      PwnCount: 50000,
      Description: 'Exposed <b>SSN</b> &amp; emails',
      DataClasses: ['Social security numbers', 'Email addresses'],
      IsVerified: true,
    },
  ]);
  assert.equal(hibp.length, 1);
  assert.equal(hibp[0]!.description, 'Exposed SSN & emails');
  assert.ok(hibp[0]!.categories.includes('ssn'));

  const xon = parseXonCatalogResponse({
    exposedBreaches: [
      {
        breachID: 'SampleXON',
        domain: 'sample.org',
        breachedDate: '2023-11-20T00:00:00Z',
        exposedRecords: 1200,
        exposureDescription: '<p>Phone leak</p>',
        exposedData: ['Phone numbers'],
        verified: true,
      },
    ],
  });
  assert.equal(xon[0]!.description, 'Phone leak');
  assert.ok(xon[0]!.categories.includes('phone'));
});

test('merge breach sources and compute risk', () => {
  const xon = parseXposedOrNotResponse('alice@example.com', {
    ExposedBreaches: {
      breaches_details: [
        {
          breach: 'ExampleSite',
          domain: 'examplesite.com',
          xposed_date: '2023',
          xposed_records: 9000,
          xposed_data: 'Emails;Passwords',
          password_risk: 'plaintext',
          verified: 'yes',
        },
      ],
    },
    PastesSummary: { cnt: 2 },
    BreachMetrics: { risk: [{ risk_score: 62, risk_label: 'High' }] },
  });
  const lc = parseLeakCheckResponse('alice@example.com', 'email', {
    success: true,
    fields: ['email', 'ssn'],
    sources: [{ name: 'examplesite.com', date: '2023-05' }],
  });
  const hr = parseHudsonRockResponse('alice@example.com', 'email', {
    stealers: [{ date_compromised: '2024-01-10', operating_system: 'Windows 11', malware_path: 'C:/temp' }],
  });
  const merged = mergeBreachScanRuns({
    query: 'alice@example.com',
    queryType: 'email',
    memberId: 'mem-1',
    xposed: xon,
    leakCheck: lc,
    hudsonRock: hr,
    sourcesChecked: ['XposedOrNot', 'LeakCheck', 'Hudson Rock'],
  });
  assert.equal(merged.breachCount, 2);
  assert.equal(merged.riskLabel, 'Critical');
  assert.equal(merged.stealerCount, 1);
  assert.ok(merged.exposedDataClasses.includes('Social security numbers'));
});

test('protection plan prioritization', () => {
  const plan = buildProtectionPlan({ dob: 1, address: 1 }, ['freeze-equifax']);
  const equifax = plan.find((s) => s.id === 'freeze-equifax')!;
  const experian = plan.find((s) => s.id === 'freeze-experian')!;
  assert.equal(equifax.completed, true);
  assert.equal(experian.priority, 'High');
  assert.equal(plan[plan.length - 1]!.id, 'freeze-equifax');
});

test('SSRF hostname guard blocks private and loopback addresses', async () => {
  assert.equal(await isPublicHostname('127.0.0.1'), false);
  assert.equal(await isPublicHostname('localhost'), false);
  assert.equal(await isPublicHostname('169.254.169.254'), false);
  assert.equal(await isPublicHostname('10.0.0.5'), false);
  assert.equal(await isPublicHostname('192.168.1.10'), false);
  assert.equal(await isPublicHostname('metadata.google.internal'), false);
});

test('reply classifier identifies ID verification stall and drafts rebuttal', () => {
  const res = classifyBrokerReply(
    'Please upload a copy of your government-issued photo ID. Ticket #AB-12345',
    {
      id: 'mem-1',
      role: 'admin',
      full_name: 'Alice Morgan',
      relationship: 'Admin',
      privacy_email: 'alice@example.com',
      password_hash: '',
      jurisdiction: 'US-CA',
      city: 'Austin',
      region: 'TX',
      aliases: [],
      sensitive_identity: {},
      created_at: new Date().toISOString(),
    },
    loadDefaultBrokers()[0]!,
    'BS-2026-ABCDEF',
  );
  assert.equal(res.excuseType, 'id_verification_stall');
  assert.equal(res.recommendedStatus, 'rebuttal_needed');
  assert.equal(res.extractedTicketId, 'AB-12345');
  assert.ok(res.rebuttalBody.includes('11 CCR § 7060'));
});

test('Hono API full lifecycle: onboarding, auth, profile vault, brokers, breaches', async () => {
  const repo = new LocalJsonRepository(null);
  await repo.init();
  const { app } = createApp({
    repo,
    fetchJson: async (url) => {
      if (url.includes('xposedornot.com/v1/breach-analytics')) {
        return {
          ExposedBreaches: {
            breaches_details: [
              {
                breach: 'AcmeLeak',
                domain: 'acme.example',
                xposed_date: '2024',
                xposed_records: 15000,
                xposed_data: 'Emails;Social security numbers;Dates of birth',
                password_risk: 'unknown',
                verified: 'yes',
              },
            ],
          },
          BreachMetrics: { risk: [{ risk_score: 72, risk_label: 'High' }] },
        };
      }
      return null;
    },
  });

  // Unauthenticated check
  const healthRes = await app.request('/api/health');
  assert.equal(healthRes.status, 200);
  const statusRes = await app.request('/api/auth/status');
  const statusJson = (await statusRes.json()) as { hasAccounts: boolean; user: unknown };
  assert.equal(statusJson.hasAccounts, false);
  assert.equal(statusJson.user, null);

  // Onboarding
  const onboardRes = await app.request('/api/auth/onboarding', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: 'Alice Morgan',
      privacyEmail: 'alice@example.com',
      password: 'StrongPassword!123',
      jurisdiction: 'US-CA',
    }),
  });
  assert.equal(onboardRes.status, 201);
  const onboardJson = (await onboardRes.json()) as { token: string; user: { id: string; role: string } };
  assert.equal(onboardJson.user.role, 'admin');
  const authHeaders = {
    Authorization: `Bearer ${onboardJson.token}`,
    'Content-Type': 'application/json',
  };

  // Second onboarding blocked
  const dupOnboard = await app.request('/api/auth/onboarding', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: 'Bob',
      privacyEmail: 'bob@example.com',
      password: 'StrongPassword!123',
      jurisdiction: 'US-CA',
    }),
  });
  assert.equal(dupOnboard.status, 409);

  // Update profile with zero-plaintext vault fields
  const profRes = await app.request('/api/account/profile', {
    method: 'PUT',
    headers: authHeaders,
    body: JSON.stringify({
      fullName: 'Alice Morgan',
      privacyEmail: 'alice@example.com',
      jurisdiction: 'US-CA',
      city: 'San Francisco',
      region: 'CA',
      aliases: ['ali.morgan'],
      dateOfBirth: '1990-02-14',
      streetAddress: '100 Market St',
      postalCode: '94105',
      phones: ['+1 555 010 2020'],
      ips: ['203.0.113.10'],
      ssnInput: '123-45-6789',
    }),
  });
  assert.equal(profRes.status, 200);
  const profJson = (await profRes.json()) as {
    user: { sensitiveIdentity: { ssn?: { masked: string; salt?: string } } };
  };
  assert.equal(profJson.user.sensitiveIdentity.ssn?.masked, '•••-••-6789');
  assert.equal('salt' in (profJson.user.sensitiveIdentity.ssn ?? {}), false);

  // Brokers list seeded
  const brokersRes = await app.request('/api/brokers', { headers: authHeaders });
  assert.equal(brokersRes.status, 200);
  const brokersJson = (await brokersRes.json()) as { brokers: Array<{ id: string }> };
  assert.ok(brokersJson.brokers.length >= 50);

  // Breach check via mocked fetcher
  const breachRes = await app.request('/api/breaches/check', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ query: 'alice@example.com', queryType: 'auto' }),
  });
  assert.equal(breachRes.status, 200);
  const breachJson = (await breachRes.json()) as {
    scans: Array<{ breachCount: number; riskLabel: string }>;
    categoryCounts: Record<string, number>;
  };
  assert.equal(breachJson.scans[0]!.breachCount, 1);
  assert.equal(breachJson.scans[0]!.riskLabel, 'High');
  assert.equal(breachJson.categoryCounts.ssn, 1);
  assert.equal(breachJson.categoryCounts.dob, 1);

  // Protection step toggle
  const stepRes = await app.request('/api/breaches/protection-step', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ stepId: 'freeze-equifax', completed: true }),
  });
  assert.equal(stepRes.status, 200);
  const stepJson = (await stepRes.json()) as { completedProtectionSteps: string[] };
  assert.deepEqual(stepJson.completedProtectionSteps, ['freeze-equifax']);

  // Create non-admin member & check RBAC
  const memRes = await app.request('/api/members', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      fullName: 'Sam Morgan',
      privacyEmail: 'sam@example.com',
      password: 'MemberPassword!123',
      role: 'member',
      jurisdiction: 'EU',
    }),
  });
  assert.equal(memRes.status, 201);

  const memberLogin = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'sam@example.com', password: 'MemberPassword!123' }),
  });
  assert.equal(memberLogin.status, 200);
  const memberJson = (await memberLogin.json()) as { token: string };
  const adminOnly = await app.request('/api/email-settings', {
    headers: { Authorization: `Bearer ${memberJson.token}` },
  });
  assert.equal(adminOnly.status, 403);
});

test('JWT access tokens and rotating refresh tokens prevent stale session failures', async () => {
  const repo = new LocalJsonRepository(null);
  await repo.init();
  const { app } = createApp({ repo, jwtSecret: 'test-jwt-secret-key-for-unit-tests-12345' });

  const onboardRes = await app.request('/api/auth/onboarding', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: 'Alice Morgan',
      privacyEmail: 'alice@example.com',
      password: 'StrongPassword!123',
      jurisdiction: 'US-CA',
    }),
  });
  assert.equal(onboardRes.status, 201);
  const setCookie = onboardRes.headers.get('set-cookie') || '';
  assert.ok(setCookie.includes('bs_refresh='));
  assert.ok(setCookie.includes('HttpOnly'));

  const session1 = (await onboardRes.json()) as {
    accessToken: string;
    token: string;
    refreshToken: string;
    expiresIn: number;
  };
  assert.equal(session1.accessToken.split('.').length, 3);
  assert.equal(session1.token, session1.accessToken);
  assert.equal(session1.expiresIn, 900);

  // Refresh rotates the old token and issues a new valid JWT.
  const refreshRes = await app.request('/api/auth/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: session1.refreshToken }),
  });
  assert.equal(refreshRes.status, 200);
  const session2 = (await refreshRes.json()) as { accessToken: string; refreshToken: string };
  assert.notEqual(session2.refreshToken, session1.refreshToken);
  assert.equal(session2.accessToken.split('.').length, 3);

  // Replaying the rotated refresh token must fail.
  const replayRes = await app.request('/api/auth/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: session1.refreshToken }),
  });
  assert.equal(replayRes.status, 401);

  // New access token works on protected routes.
  const meRes = await app.request('/api/auth/status', {
    headers: { Authorization: `Bearer ${session2.accessToken}` },
  });
  const meJson = (await meRes.json()) as { user: { privacyEmail: string } | null };
  assert.equal(meJson.user?.privacyEmail, 'alice@example.com');

  // Logout revokes the active refresh token even without an Authorization header.
  const logoutRes = await app.request('/api/auth/logout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: session2.refreshToken }),
  });
  assert.equal(logoutRes.status, 200);
  const afterLogoutRefresh = await app.request('/api/auth/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: session2.refreshToken }),
  });
  assert.equal(afterLogoutRefresh.status, 401);
});

test('scan-profile detects email addresses inside aliases and keeps @ intact', async () => {
  const seenUrls: string[] = [];
  const repo = new LocalJsonRepository(null);
  await repo.init();
  const { app } = createApp({
    repo,
    jwtSecret: 'test-jwt-secret-key-for-alias-test-12345',
    fetchJson: async (url) => {
      seenUrls.push(url);
      return null;
    },
  });

  const onboardRes = await app.request('/api/auth/onboarding', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: 'Alice Morgan',
      privacyEmail: 'alice@example.com',
      password: 'StrongPassword!123',
      jurisdiction: 'US-CA',
      aliases: ['alt.user@example.org', 'alicem99'],
    }),
  });
  const { accessToken } = (await onboardRes.json()) as { accessToken: string };
  const authHeaders = { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' };

  const scanRes = await app.request('/api/breaches/scan-profile', {
    method: 'POST',
    headers: authHeaders,
  });
  assert.equal(scanRes.status, 200);
  const scanJson = (await scanRes.json()) as { scans: Array<{ query: string; queryType: string }> };
  const altEmailScan = scanJson.scans.find((s) => s.query === 'alt.user@example.org');
  assert.ok(altEmailScan, 'Expected alternate email in aliases to be scanned');
  assert.equal(altEmailScan.queryType, 'email');

  const handleScan = scanJson.scans.find((s) => s.query === 'alicem99');
  assert.ok(handleScan);
  assert.equal(handleScan.queryType, 'alias');

  assert.ok(seenUrls.some((u) => u.includes('xposedornot.com') && u.includes(encodeURIComponent('alt.user@example.org'))));
  assert.ok(seenUrls.some((u) => u.includes('leakcheck.io') && u.includes(encodeURIComponent('alt.user@example.org'))));
  assert.ok(seenUrls.some((u) => u.includes('search-by-email') && u.includes(encodeURIComponent('alt.user@example.org'))));
});

test('request message preview returns statutory email for queued requests', async () => {
  const repo = new LocalJsonRepository(null);
  await repo.init();
  const { app } = createApp({ repo, jwtSecret: 'test-jwt-secret-key-for-preview-test-123' });

  const onboardRes = await app.request('/api/auth/onboarding', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: 'Alice Morgan',
      privacyEmail: 'alice@example.com',
      password: 'StrongPassword!123',
      jurisdiction: 'US-CA',
    }),
  });
  const { accessToken, user } = (await onboardRes.json()) as { accessToken: string; user: { id: string } };
  const authHeaders = { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' };

  const broker = loadDefaultBrokers()[0]!;
  const queueRes = await app.request('/api/requests/queue', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ memberId: user.id, brokerIds: [broker.id] }),
  });
  assert.equal(queueRes.status, 201);

  const listRes = await app.request('/api/requests', { headers: authHeaders });
  const requests = (await listRes.json()) as Array<{ id: string; referenceId: string }>;
  assert.equal(requests.length, 1);

  const previewRes = await app.request(`/api/requests/${requests[0]!.id}/preview`, { headers: authHeaders });
  assert.equal(previewRes.status, 200);
  const preview = (await previewRes.json()) as {
    fromEmail: string;
    toEmail: string;
    subject: string;
    body: string;
    referenceId: string;
  };
  assert.equal(preview.fromEmail, 'alice@example.com');
  assert.equal(preview.toEmail, broker.privacy_email);
  assert.ok(preview.subject.includes(requests[0]!.referenceId));
  assert.ok(preview.body.includes('Alice Morgan'));
  assert.ok(preview.body.includes(broker.name));
});
