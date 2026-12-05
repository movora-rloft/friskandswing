import assert from 'node:assert/strict';
import { test } from 'node:test';

const www = 'https://www.friskandswing.com';
const apex = 'https://friskandswing.com';
const env = Object.freeze({
  WEDDING_INTAKE_ENABLED: '1',
  WEDDING_NOTION_API_TOKEN: 'fictional-notion-token',
  WEDDING_NOTION_DATA_SOURCE_ID: 'a1234567-2345-4567-8901-abcdefabcdef',
  WEDDING_TURNSTILE_SECRET_KEY: 'fictional-turnstile-secret',
  WEDDING_TURNSTILE_SITE_KEY: 'public-example-site-key',
});

const wedding = () => import('../functions/api/wedding.js');

function readiness(host, bindingOverrides = {}) {
  const request = new Request(`${host}/api/wedding`);
  return wedding().then(({ onRequestGet }) => onRequestGet({ request, env: { ...env, ...bindingOverrides } }));
}

test('readiness exposes only the public site key on both production hosts', async t => {
  const outbound = t.mock.method(globalThis, 'fetch', () => assert.fail('readiness cannot use the network'));
  for (const host of [www, apex]) {
    const response = await readiness(host);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await response.json(), { siteKey: env.WEDDING_TURNSTILE_SITE_KEY });
  }
  assert.equal(outbound.mock.callCount(), 0);
});

test('readiness is unavailable outside production and when any scoped binding is absent', async t => {
  const outbound = t.mock.method(globalThis, 'fetch', () => assert.fail('readiness cannot use the network'));
  for (const host of ['https://staging.friskandswing.pages.dev', `${apex}:8443`, 'http://friskandswing.com']) {
    const response = await readiness(host);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: 'Not found.' });
  }
  for (const key of Object.keys(env)) {
    const response = await readiness(www, { [key]: '  ' });
    assert.equal(response.status, 503, key);
    assert.deepEqual(await response.json(), { error: 'Service unavailable.' });
  }
  assert.equal((await readiness(apex, { WEDDING_INTAKE_ENABLED: 'true' })).status, 503);
  assert.equal(outbound.mock.callCount(), 0);
});

const fixture = Object.freeze({
  name: '  Sample Couple  ',
  whatsapp: '012-345 6789',
  whatsappConfirm: '+60 12 345-6789',
  weddingDate: '2096-02-29',
  note: 'An example with "quotes" and a\nsecond line.',
  turnstileToken: 'fictional-challenge-token',
});
const siteverify = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const createPage = 'https://api.notion.com/v1/pages';
const successfulChallenge = { success: true, hostname: 'www.friskandswing.com', action: 'wedding_enquiry' };

function submit(input = fixture, { host = www, origin = host, bindingOverrides = {}, headers = {}, body } = {}) {
  const requestHeaders = { 'Content-Type': 'application/json; charset=utf-8', ...headers };
  if (origin !== null) requestHeaders.Origin = origin;
  const request = new Request(`${host}/api/wedding`, {
    method: 'POST', headers: requestHeaders, body: body ?? JSON.stringify(input), duplex: 'half',
  });
  return wedding().then(({ onRequestPost }) => onRequestPost({ request, env: { ...env, ...bindingOverrides } }));
}

test('a verified enquiry creates a single Lead Desk record, without echoing it', async t => {
  const outbound = t.mock.method(globalThis, 'fetch', async url => {
    if (url === siteverify) return Response.json(successfulChallenge);
    assert.equal(url, createPage);
    return Response.json({ id: 'not-for-the-caller' });
  });
  const response = await submit();
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await response.json(), { ok: true });
  assert.deepEqual(outbound.mock.calls.map(({ arguments: [url] }) => url), [siteverify, createPage]);
  const [, verify] = outbound.mock.calls[0].arguments;
  assert.equal(verify.method, 'POST');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(verify.body)), {
    secret: env.WEDDING_TURNSTILE_SECRET_KEY, response: fixture.turnstileToken,
  });
  const [, create] = outbound.mock.calls[1].arguments;
  assert.equal(create.method, 'POST');
  assert.equal(new Headers(create.headers).get('Authorization'), `Bearer ${env.WEDDING_NOTION_API_TOKEN}`);
  assert.equal(new Headers(create.headers).get('Notion-Version'), '2026-03-11');
  const { parent, properties, children } = JSON.parse(create.body);
  assert.deepEqual(parent, { type: 'data_source_id', data_source_id: env.WEDDING_NOTION_DATA_SOURCE_ID });
  const { 'Last Synced': lastSynced, ...otherProperties } = properties;
  assert.ok(Number.isFinite(Date.parse(lastSynced.date.start)));
  assert.deepEqual(otherProperties, {
    Client: { title: [{ type: 'text', text: { content: 'Sample Couple' } }] },
    Mobile: { phone_number: '+60123456789' },
    Source: { select: { name: 'Frisk & Swing' } },
    Stage: { select: { name: 'New lead' } },
    'Next Action': { select: { name: 'Book consultation' } },
    'Wedding Date': { date: { start: fixture.weddingDate } },
    'Sync Ready': { checkbox: true },
  });
  assert.equal(children.length, 1);
  assert.equal(children[0].type, 'paragraph');
  const blockText = children[0].paragraph.rich_text.map(run => run.text.content).join('');
  assert.match(blockText, /^Lead desk data \[[^\]]+\]\n/);
  assert.deepEqual(JSON.parse(blockText.slice(blockText.indexOf('\n') + 1)), { notes: fixture.note });
});

test('invalid inputs are rejected before contacting either service', async t => {
  const outbound = t.mock.method(globalThis, 'fetch', () => assert.fail('invalid input must make no outbound requests'));
  for (const [label, input] of [
    ['missing body object', null],
    ['array body', [fixture]],
    ['blank name', { ...fixture, name: '  ' }],
    ['numeric name', { ...fixture, name: 123 }],
    ['long name', { ...fixture, name: 'x'.repeat(81) }],
    ['numeric phone', { ...fixture, whatsapp: 123456789 }],
    ['long phone', { ...fixture, whatsapp: fixture.whatsapp.padEnd(25, ' ') }],
    ['landline', { ...fixture, whatsapp: '03-1234 5678', whatsappConfirm: '+60 3 1234 5678' }],
    ['unsupported prefix', { ...fixture, whatsapp: '015-123 4567', whatsappConfirm: '+60 15 123 4567' }],
    ['ambiguous 011 length', { ...fixture, whatsapp: '011-123 4567', whatsappConfirm: '+60 11 123 4567' }],
    ['different numbers', { ...fixture, whatsappConfirm: '012-345 6780' }],
    ['non-ISO date', { ...fixture, weddingDate: '6/5/2027' }],
    ['impossible date', { ...fixture, weddingDate: '2099-02-29' }],
    ['non-string date', { ...fixture, weddingDate: null }],
    ['non-string note', { ...fixture, note: [] }],
    ['long note', { ...fixture, note: 'x'.repeat(601) }],
    ['blank challenge', { ...fixture, turnstileToken: ' ' }],
    ['long challenge', { ...fixture, turnstileToken: 'x'.repeat(2049) }],
    ['extra fields', { ...fixture, source: 'caller-supplied' }],
  ]) {
    const response = await submit(input);
    assert.equal(response.status, 400, label);
    assert.deepEqual(await response.json(), { error: 'Invalid request.' });
  }
  assert.equal((await submit(fixture, { body: '{invalid' })).status, 400);
  assert.equal(outbound.mock.callCount(), 0);
});

test('requests exceeding the byte limit are stopped even without Content-Length', async t => {
  const outbound = t.mock.method(globalThis, 'fetch', () => assert.fail('oversized input must make no outbound requests'));
  assert.equal((await submit(fixture, { headers: { 'Content-Length': '8193' } })).status, 413);
  const body = new ReadableStream({ start(controller) {
    const encoder = new TextEncoder();
    // Fewer than 8192 JS characters, but more than 8192 UTF-8 bytes.
    const encoded = encoder.encode(JSON.stringify({ ...fixture, note: '雪'.repeat(3000) }));
    controller.enqueue(encoded.slice(0, 4096));
    controller.enqueue(encoded.slice(4096));
    controller.close();
  } });
  const response = await submit(fixture, { body });
  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), { error: 'Invalid request.' });
  assert.equal(outbound.mock.callCount(), 0);
});

test('POST accepts only same-origin JSON on configured production hosts', async t => {
  const outbound = t.mock.method(globalThis, 'fetch', () => assert.fail('blocked requests cannot use the network'));
  for (const [options, status] of [
    [{ host: 'https://staging.friskandswing.pages.dev', origin: www }, 404],
    [{ host: 'http://www.friskandswing.com' }, 404],
    [{ host: `${www}:8443` }, 404],
    [{ origin: apex }, 403],
    [{ origin: null }, 403],
    [{ origin: 'null' }, 403],
    [{ origin: `${www}.example.test` }, 403],
    [{ headers: { 'Content-Type': 'application/jsonp' } }, 415],
    ...Object.keys(env).map(key => [{ bindingOverrides: { [key]: undefined } }, 503]),
    [{ bindingOverrides: { WEDDING_INTAKE_ENABLED: '0' } }, 503],
  ]) {
    const response = await submit(fixture, options);
    assert.equal(response.status, status, JSON.stringify(options));
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
  }
  assert.equal(outbound.mock.callCount(), 0);
});

test('an apex enquiry can omit date and note and use an 011 Malaysian mobile', async t => {
  const outbound = t.mock.method(globalThis, 'fetch', async url => url === siteverify
    ? Response.json({ ...successfulChallenge, hostname: 'friskandswing.com' })
    : Response.json({ id: 'not-for-the-caller' }));
  const minimal = { name: 'A'.repeat(80), whatsapp: '011-1234 5678', whatsappConfirm: '+60 11 1234 5678', turnstileToken: 'x'.repeat(2048) };
  const response = await submit(minimal, { host: apex });
  assert.equal(response.status, 201);
  const lead = JSON.parse(outbound.mock.calls[1].arguments[1].body);
  assert.equal(lead.properties.Mobile.phone_number, '+601112345678');
  assert.equal(lead.properties['Wedding Date'], undefined);
  assert.equal(lead.children, undefined);
});

test('Turnstile success must be boolean true with the exact request hostname and action', async t => {
  let verdict;
  const outbound = t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, siteverify);
    return Response.json(verdict);
  });
  for (verdict of [
    { ...successfulChallenge, success: false },
    { ...successfulChallenge, success: 'true' },
    { ...successfulChallenge, hostname: 'friskandswing.com' },
    { ...successfulChallenge, hostname: 'staging.friskandswing.pages.dev' },
    { ...successfulChallenge, action: 'trial_enquiry' },
    { success: true },
  ]) {
    const response = await submit();
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: 'Invalid request.' });
  }
  assert.ok(outbound.mock.calls.every(({ arguments: [url] }) => url === siteverify));
});

test('upstream redirects are rejected without forwarding credentials or lead data', async t => {
  const logs = t.mock.method(console, 'warn', () => {});
  let redirectAt = siteverify;
  const outbound = t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === redirectAt) return Response.redirect('https://fixture.invalid/', 307);
    assert.equal(url, siteverify);
    return Response.json(successfulChallenge);
  });
  for (const [target, stage, expectedCalls] of [[siteverify, 'turnstile', [siteverify]], [createPage, 'notion', [siteverify, createPage]]]) {
    redirectAt = target;
    outbound.mock.resetCalls();
    logs.mock.resetCalls();
    assert.equal((await submit()).status, 502);
    assert.deepEqual(outbound.mock.calls.map(({ arguments: [url, init] }) => [url, init.redirect]), expectedCalls.map(url => [url, 'manual']));
    assert.equal(logs.mock.callCount(), 1);
    const { requestId, ...entry } = JSON.parse(logs.mock.calls[0].arguments[0]);
    assert.deepEqual(entry, { event: 'wedding_intake_failure', stage, reason: 'upstream_http', upstreamStatus: 307 });
  }
});

test('submission diagnostics distinguish failures without exposing payloads or upstream messages', async t => {
  const logs = t.mock.method(console, 'warn', () => {});
  const cases = [
    ['turnstile', 'rejected', 403, siteverify, Response.json({ success: false, 'error-codes': ['invalid-input-secret', fixture.turnstileToken] }), { codes: ['invalid-input-secret'] }],
    ['turnstile', 'hostname_mismatch', 403, siteverify, Response.json({ ...successfulChallenge, hostname: fixture.name }), {}],
    ['turnstile', 'action_mismatch', 403, siteverify, Response.json({ ...successfulChallenge, action: fixture.note }), {}],
    ['turnstile', 'upstream_http', 502, siteverify, new Response(fixture.note, { status: 503 }), { upstreamStatus: 503 }],
    ['turnstile', 'invalid_response', 502, siteverify, new Response(fixture.note), {}],
    ['notion', 'upstream_http', 502, createPage, Response.json({ code: 'object_not_found', message: fixture.note }, { status: 404 }), { upstreamStatus: 404, code: 'object_not_found' }],
    ['notion', 'upstream_http', 502, createPage, Response.json({ code: fixture.note }, { status: 400 }), { upstreamStatus: 400 }],
    ['notion', 'upstream_http', 502, createPage, new Response(fixture.note, { status: 503 }), { upstreamStatus: 503 }],
    ['notion', 'timeout', 502, createPage, new DOMException(fixture.name, 'TimeoutError'), {}],
    ['turnstile', 'transport_error', 502, siteverify, new Error(env.WEDDING_TURNSTILE_SECRET_KEY), {}],
  ];
  const ids = new Set();
  for (const [stage, reason, status, failAt, upstream, details] of cases) {
    const outbound = t.mock.method(globalThis, 'fetch', async url => {
      if (url !== failAt) {
        assert.equal(url, siteverify);
        return Response.json(successfulChallenge);
      }
      if (upstream instanceof Error) throw upstream;
      return upstream;
    });
    try {
      const before = logs.mock.callCount();
      const response = await submit();
      assert.equal(response.status, status);
      assert.deepEqual(await response.json(), { error: status === 403 ? 'Invalid request.' : 'Service unavailable.' });
      assert.equal(logs.mock.callCount(), before + 1);
      assert.equal(logs.mock.calls[before].arguments.length, 1);
      const entry = JSON.parse(logs.mock.calls[before].arguments[0]);
      const { requestId, ...fields } = entry;
      assert.match(requestId, /^[0-9a-f-]{36}$/);
      assert.equal(ids.has(requestId), false);
      ids.add(requestId);
      assert.deepEqual(fields, { event: 'wedding_intake_failure', stage, reason, ...details });
      assert.deepEqual(outbound.mock.calls.map(c => c.arguments[0]), failAt === siteverify ? [siteverify] : [siteverify, createPage]);
    } finally {
      outbound.mock.restore();
    }
  }
});

test('upstream failures produce a generic error without saving an unverified lead or retrying a write', async t => {
  const confidential = 'fictional confidential diagnostic';
  for (const path of [siteverify, createPage]) {
    for (const kind of ['http', 'network', ...(path === siteverify ? ['malformed'] : [])]) {
      const outbound = t.mock.method(globalThis, 'fetch', async (url, options) => {
        assert.equal(options.redirect, 'manual');
        assert.ok(options.signal instanceof AbortSignal);
        if (url !== path) return Response.json(successfulChallenge);
        if (kind === 'network') throw new Error(confidential);
        return new Response(confidential, { status: kind === 'http' ? 500 : 200 });
      });
      try {
        const response = await submit();
        assert.equal(response.status, 502);
        assert.deepEqual(await response.json(), { error: 'Service unavailable.' });
        const urls = outbound.mock.calls.map(({ arguments: [url] }) => url);
        assert.deepEqual(urls, path === siteverify ? [siteverify] : [siteverify, createPage]);
      } finally {
        outbound.mock.restore();
      }
    }
  }
});
