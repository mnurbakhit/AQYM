import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const SQL_ENV_KEYS = [
  'SQL_HOST',
  'SQL_PORT',
  'SQL_USER',
  'SQL_PASSWORD',
  'SQL_DATABASE',
  'SQL_INSTANCE_CONNECTION_NAME',
  'DATABASE_URL',
];
for (const k of SQL_ENV_KEYS) delete process.env[k];

const {
  SsrfBlockedError,
  isPrivateOrReservedIp,
  isBlockedHostname,
  resolveValidatedTarget,
  safeOutboundFetch,
} = await import('../serverSsrf.ts');

const { validateCustomHttpsUrl, paymentCredentialUpdates } = await import('../serverBillingCredentials.ts');
const {
  shouldDisplayRunNotice,
  clearEditorRunNotice,
} = await import('../src/utils/runNotice.ts');

test('SSRF IP and hostname guards block loopback, CGNAT, metadata, numeric, NAT64, 6to4, and mapped IPv6 targets', async () => {
  for (const ip of [
    '127.0.0.1',
    '10.0.0.5',
    '100.64.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '192.168.1.1',
    '::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '0:0:0:0:0:ffff:7f00:1',
    '::ffff:a9fe:a9fe',
    '64:ff9b::127.0.0.1',
    '2002:7f00:1::',
    'fc00::1',
    'fe80::1',
  ]) {
    assert.equal(isPrivateOrReservedIp(ip), true, `Expected ${ip} to be blocked`);
  }
  assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);
  assert.equal(isPrivateOrReservedIp('2606:4700:4700::1111'), false);

  for (const host of ['localhost', 'sub.localhost', 'metadata.google.internal', 'db.internal', '2130706433', '0x7f000001']) {
    assert.equal(isBlockedHostname(host), true, `Expected hostname ${host} to be blocked`);
  }
  assert.equal(isBlockedHostname('api.example.com'), false);

  await assert.rejects(resolveValidatedTarget('http://127.0.0.1:3100/health', true), SsrfBlockedError);
  await assert.rejects(resolveValidatedTarget('https://[::ffff:127.0.0.1]/hook', true), SsrfBlockedError);
  await assert.rejects(resolveValidatedTarget('https://user:pass@example.com/hook', true), SsrfBlockedError);
  await assert.rejects(resolveValidatedTarget('ftp://example.com/file', true), SsrfBlockedError);
});

test('validateCustomHttpsUrl enforces public HTTPS and rejects CGNAT, numeric IP, and normalized mapped IPv6', () => {
  for (const bad of [
    'http://payments.example.com',
    'https://100.64.0.1/callback',
    'https://2130706433/callback',
    'https://[::ffff:127.0.0.1]/callback',
    'https://[::ffff:169.254.169.254]/latest/meta-data',
    'https://metadata.google.internal/computeMetadata/v1/',
    'https://secret:token@payments.example.com/api',
  ]) {
    assert.equal(validateCustomHttpsUrl(bad), undefined, `Expected ${bad} to be rejected`);
    assert.throws(
      () => paymentCredentialUpdates('custom', 'live', { CUSTOM_LIVE_ENDPOINT_URL: bad }),
      /public HTTPS URL/i
    );
  }
  assert.equal(validateCustomHttpsUrl('https://payments.example.com/v1/charge'), 'https://payments.example.com/v1/charge');
});

test('safeOutboundFetch strips sensitive headers across cross-origin redirects, downgrades 302 POST to GET, and caps response bytes', async () => {
  let receivedHeadersOnTarget = {};
  let receivedMethodOnTarget = '';

  const targetServer = http.createServer((req, res) => {
    receivedHeadersOnTarget = req.headers;
    receivedMethodOnTarget = req.method || '';
    if (req.url === '/large') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('A'.repeat(2048));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });

  await new Promise((resolve) => targetServer.listen(0, '127.0.0.1', resolve));
  const targetPort = targetServer.address().port;

  const redirectServer = http.createServer((req, res) => {
    res.writeHead(302, {
      Location: `http://127.0.0.1:${targetPort}/final`,
    });
    res.end();
  });
  await new Promise((resolve) => redirectServer.listen(0, '127.0.0.1', resolve));
  const redirectPort = redirectServer.address().port;

  try {
    const res = await safeOutboundFetch(
      `http://127.0.0.1:${redirectPort}/start`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer super-secret',
          Cookie: 'a2u_session=xyz',
          'X-API-Key': 'key-123',
          'X-Safe-Trace': 'trace-1',
          'Content-Type': 'application/json',
        },
        body: { ping: true },
      },
      false,
      2
    );

    assert.equal(res.status, 200);
    assert.equal(receivedMethodOnTarget, 'GET');
    assert.equal(receivedHeadersOnTarget.authorization, undefined);
    assert.equal(receivedHeadersOnTarget.cookie, undefined);
    assert.equal(receivedHeadersOnTarget['x-api-key'], undefined);
    assert.equal(receivedHeadersOnTarget['content-type'], undefined);
    assert.equal(receivedHeadersOnTarget['x-safe-trace'], 'trace-1');

    await assert.rejects(
      safeOutboundFetch(
        `http://127.0.0.1:${targetPort}/large`,
        { method: 'GET', maxBytes: 512 },
        false,
        0
      ),
      SsrfBlockedError
    );

    await assert.rejects(
      safeOutboundFetch(
        `http://127.0.0.1:${redirectPort}/start`,
        { method: 'GET' },
        false,
        0
      ),
      SsrfBlockedError
    );
  } finally {
    await new Promise((resolve) => redirectServer.close(resolve));
    await new Promise((resolve) => targetServer.close(resolve));
  }
});

test('runNotice visibility helpers clear editor runtime and paid-plan errors when exiting editor or switching workflows', () => {
  const editorErr = {
    type: 'error',
    text: 'Daily execution limit reached for your plan. Upgrade in Insights.',
    section: 'editor',
    workflowId: 'wf_1',
  };

  assert.equal(shouldDisplayRunNotice(editorErr, 'editor', 'wf_1'), true);
  assert.equal(shouldDisplayRunNotice(editorErr, 'editor', 'wf_2'), false);
  assert.equal(shouldDisplayRunNotice(editorErr, 'insights', 'wf_1'), false);
  assert.equal(shouldDisplayRunNotice(editorErr, 'workflows', 'wf_1'), false);
  assert.equal(clearEditorRunNotice(editorErr), null);

  const insightsUpgradeNotice = {
    type: 'error',
    text: 'Workflow limit reached (3/3). Upgrade your plan in Insights.',
    section: 'insights',
  };
  assert.equal(shouldDisplayRunNotice(insightsUpgradeNotice, 'insights', 'wf_1'), true);
  assert.equal(shouldDisplayRunNotice(insightsUpgradeNotice, 'editor', 'wf_1'), false);
  assert.deepEqual(clearEditorRunNotice(insightsUpgradeNotice), insightsUpgradeNotice);
});
